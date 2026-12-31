//! The list of the account's sign-ins, and ending them.
use super::*;
use axum::extract::Path;

const SESSION_REQUESTS_PER_WINDOW: usize = 60;
const SESSION_REQUEST_WINDOW: Duration = Duration::from_secs(5 * 60);

async fn limit(state: &AppState, claims: &Claims) -> Result<(), AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:sessions:{}", claims.sub),
        SESSION_REQUESTS_PER_WINDOW,
        SESSION_REQUEST_WINDOW,
        "Too many requests. Please wait a moment and try again.",
    )
    .await
}

#[derive(Debug, serde::Serialize)]
pub(super) struct SessionList {
    sessions: Vec<sessions::SessionView>,
}

/// GET /api/auth/sessions — where the account is signed in.
pub(super) async fn list_sessions(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<SessionList>, AppError> {
    limit(&state, &claims).await?;
    Ok(Json(SessionList {
        sessions: sessions::list(&state.db, &claims).await?,
    }))
}

/// DELETE /api/auth/sessions/{id} — signs one device out; its live connection ends at once.
pub(super) async fn end_session(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    limit(&state, &claims).await?;
    if !sessions::end_one(&state.db, claims.sub, id).await? {
        return Err(AppError::NotFound(
            "This device is already signed out".into(),
        ));
    }
    crate::ws::recheck_user_sessions_now(&state, claims.sub);
    Ok(StatusCode::NO_CONTENT)
}

/// DELETE /api/auth/sessions — signs out every device but the one that asks.
pub(super) async fn end_other_sessions(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<serde_json::Value>, AppError> {
    limit(&state, &claims).await?;
    let ended = sessions::end_others(&state.db, &claims).await?;
    crate::ws::recheck_user_sessions_now(&state, claims.sub);
    Ok(Json(serde_json::json!({ "signed_out": ended })))
}
