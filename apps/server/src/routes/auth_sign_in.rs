//! The last step of every sign-in, whichever way the account proved itself: password or Google,
//! in a browser or handed over to the desktop app.
use super::*;

/// A proven Google identity that the account does not have yet.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(super) struct GoogleLink {
    pub(super) google_id: String,
    pub(super) email: String,
}

/// An account that proved itself but has no session yet. Kept in Redis while the sign-in moves
/// from the browser to the desktop app; it is worth nothing once the account's sessions end.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(super) struct PendingSignIn {
    pub(super) user_id: Uuid,
    pub(super) token_version: i64,
    /// Linked only when the sign-in completes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) google_link: Option<GoogleLink>,
}

impl PendingSignIn {
    pub(super) fn new(user: &User) -> Self {
        Self {
            user_id: user.id,
            token_version: user.token_version,
            google_link: None,
        }
    }

    pub(super) async fn account(&self, state: &AppState) -> Result<User, AppError> {
        sqlx::query_as::<_, User>(
            "SELECT * FROM users WHERE id = $1 AND token_version = $2 AND disabled_at IS NULL",
        )
        .bind(self.user_id)
        .bind(self.token_version)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::Unauthorized)
    }
}

/// Opens the session: links the Google identity if there is one to link, then issues the token.
pub(super) async fn complete_sign_in(
    state: &Arc<AppState>,
    pending: &PendingSignIn,
    device: Device,
) -> Result<(String, User), AppError> {
    let mut user = pending.account(state).await?;
    if let Some(link) = &pending.google_link {
        if !crate::services::auth::link_google_identity(
            &state.db,
            user.id,
            &link.google_id,
            &link.email,
        )
        .await?
        {
            return Err(AppError::Unauthorized);
        }
        crate::ws::recheck_user_sessions(state, user.id);
        user =
            sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1 AND disabled_at IS NULL")
                .bind(user.id)
                .fetch_optional(&state.db)
                .await?
                .ok_or(AppError::Unauthorized)?;
    }
    ensure_default_server_join(&state.db, user.id).await?;
    let token = open_session(state, &user, device).await?;
    Ok((token, user))
}

/// A new session of an account that needs no further proof.
pub(super) async fn open_session(
    state: &AppState,
    user: &User,
    device: Device,
) -> Result<String, AppError> {
    let mut conn = state.db.acquire().await?;
    let (token, _) = sessions::start(
        &mut conn,
        user,
        device,
        &state.jwt_secret,
        state.jwt_expiration,
    )
    .await?;
    Ok(token)
}

/// What a client gets for a completed sign-in: the cookie for browsers and the token for the
/// desktop app.
pub(super) fn signed_in(
    state: &AppState,
    token: String,
    user: User,
) -> (HeaderMap, Json<AuthResponse>) {
    (
        auth_cookie_header(state, &token),
        Json(AuthResponse {
            token,
            user: UserPublic::from(user),
        }),
    )
}
