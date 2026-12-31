//! Signed-in account settings: status, profile, username check, email change and passwords.
use super::*;
use crate::services::attachment_release::{delete_queued_files, queue_file_deletions};
use crate::services::avatar_files::{store_profile_image, StoredImage};
use crate::services::email::{send_email, SmtpAccount};
use crate::services::email_content::{EmailContent, EmailKind};
use crate::services::registration::{is_reserved_username, validate_chosen_username};

#[derive(Debug, serde::Deserialize)]
pub(super) struct UpdateStatusRequest {
    pub(super) status: String,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct UpdateProfileRequest {
    pub(super) avatar_url: Option<String>,
    pub(super) clear_avatar: Option<bool>,
    /// A `data:` image.
    pub(super) banner: Option<String>,
    pub(super) clear_banner: Option<bool>,
    pub(super) dm_privacy: Option<String>,
    pub(super) username: Option<String>,
    pub(super) about_me: Option<String>,
    /// The status message; an empty text removes it.
    pub(super) status_text: Option<String>,
    /// How long the new status message stays; without it, until it is changed.
    pub(super) status_duration_secs: Option<i64>,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct ChangePasswordRequest {
    pub(super) old_password: String,
    pub(super) new_password: String,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct SetPasswordRequest {
    pub(super) new_password: String,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct RequestEmailVerificationRequest {
    pub(super) email: Option<String>,
    /// Required to change the address of an account that has a password.
    pub(super) current_password: Option<String>,
    /// Language of the app, for the email.
    pub(super) language: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct ConfirmEmailVerificationRequest {
    pub(super) token: String,
}

#[derive(Debug, serde::Serialize)]
pub(super) struct ConfirmEmailVerificationResponse {
    pub(super) message: String,
}

/// POST /api/auth/set-password
/// Allows Google-only users to add a local password for the first time.
pub(super) async fn set_password(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    headers: HeaderMap,
    Json(body): Json<SetPasswordRequest>,
) -> Result<(HeaderMap, Json<AuthResponse>), AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:set_password:{}", claims.sub),
        5,
        Duration::from_secs(60 * 60),
        "Too many password set attempts. Please wait.",
    )
    .await?;

    if body.new_password.len() < 8 {
        return Err(AppError::Validation(
            "New password must be at least 8 characters".into(),
        ));
    }
    ensure_password_within_limit(&body.new_password)?;

    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("User not found".into()))?;

    if user.google_id.is_none() {
        return Err(AppError::Validation(
            "This account is not connected to Google Sign-In.".into(),
        ));
    }
    if user.password_hash != "oauth" {
        return Err(AppError::Validation(
            "Password is already set. Use change password.".into(),
        ));
    }
    // A first password is a lasting second way into the account, so a stolen older session
    // must not be able to add one: like a data export, it needs a recent Google sign-in.
    let now = crate::timestamp::Timestamp::now().timestamp().max(0) as usize;
    if now.saturating_sub(claims.iat) > DATA_EXPORT_REAUTH_MAX_AGE_SECS {
        return Err(AppError::ReauthenticationRequired(
            "Sign in with Google again before setting a password".into(),
        ));
    }

    let password_hash = hash_password_async(&body.new_password).await?;
    // Only replaces the Google-only marker, so two concurrent requests cannot both set one.
    let mut tx = state.db.begin().await?;
    let updated = sqlx::query_as::<_, User>(
        r#"UPDATE users
           SET password_hash = $1, token_version = token_version + 1
           WHERE id = $2 AND password_hash = 'oauth'
           RETURNING *"#,
    )
    .bind(&password_hash)
    .bind(claims.sub)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::Validation(
        "Password is already set. Use change password.".into(),
    ))?;
    revoke_pending_account_tokens(&mut tx, claims.sub).await?;
    // This device goes on in a new session; the others are signed out.
    let (token, session) = sessions::start(
        &mut tx,
        &updated,
        Device::from_headers(&headers),
        &state.jwt_secret,
        state.jwt_expiration,
    )
    .await?;
    sqlx::query("UPDATE push_subscriptions SET session_id = $1 WHERE session_id = $2")
        .bind(session)
        .bind(sessions::session_id(&claims))
        .execute(&mut *tx)
        .await?;
    sessions::forget_all(&mut tx, claims.sub, Some(session)).await?;
    tx.commit().await?;
    crate::ws::recheck_user_sessions(&state, claims.sub);

    Ok(signed_in(&state, token, updated))
}

#[derive(Debug, serde::Deserialize)]
pub(super) struct CheckUsernameQuery {
    pub(super) username: Option<String>,
}

/// GET /api/auth/check-username?username=xxx — returns { "available": bool } (true if no other user has that username).
/// Rate limited to prevent user enumeration (brute-force discovery of registered usernames).
pub(super) async fn check_username(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Query(q): Query<CheckUsernameQuery>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:check_username:{}", claims.sub),
        10,
        Duration::from_secs(60),
        "Too many username checks. Please wait a moment.",
    )
    .await?;
    let username = q
        .username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Validation("Missing username query".into()))?;
    if validate_username(username).is_err() {
        return Ok(Json(serde_json::json!({ "available": false })));
    }
    let taken = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM users WHERE lower(username) = lower($1) AND id <> $2",
    )
    .bind(username)
    .bind(claims.sub)
    .fetch_one(&state.db)
    .await?;
    // Only the account that already has a reserved name may keep it.
    let own_name = is_reserved_username(username)
        && sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND lower(username) = lower($2))",
        )
        .bind(claims.sub)
        .bind(username)
        .fetch_one(&state.db)
        .await?;
    let available = taken == 0 && (own_name || !is_reserved_username(username));
    Ok(Json(serde_json::json!({ "available": available })))
}

const STATUS_UPDATES_PER_MINUTE: usize = 10;

/// PATCH /api/auth/status
pub(super) async fn update_status(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<UpdateStatusRequest>,
) -> Result<Json<UserPublic>, AppError> {
    let input = body.status.trim().to_lowercase();
    let status = match input.as_str() {
        "online" => "online",
        "dnd" => "dnd",
        "invisible" | "offline" => "invisible", // backward-compatible old client value
        _ => {
            return Err(AppError::Validation(
                "Status must be one of: online, dnd, invisible".into(),
            ))
        }
    };
    if !matches!(status, "online" | "dnd" | "invisible") {
        return Err(AppError::Validation(
            "Status must be one of: online, dnd, invisible".into(),
        ));
    }

    enforce_rate_limit(
        &state.redis,
        format!("auth:status:user:{}", claims.sub),
        STATUS_UPDATES_PER_MINUTE,
        Duration::from_secs(60),
        "Too many status changes. Please wait a moment and try again.",
    )
    .await?;

    // Every change is broadcast to everyone the user shares a server with, so an unchanged
    // status is neither written nor broadcast.
    let updated = sqlx::query_as::<_, User>(
        r#"UPDATE users
           SET status = $1
           WHERE id = $2 AND status IS DISTINCT FROM $1
           RETURNING *"#,
    )
    .bind(status)
    .bind(claims.sub)
    .fetch_optional(&state.db)
    .await?;
    let Some(user) = updated else {
        let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
            .bind(claims.sub)
            .fetch_one(&state.db)
            .await?;
        return Ok(Json(UserPublic::from(user)));
    };

    // Without an open connection the user stays offline to everyone else; the saved preference
    // applies when they next connect.
    if state.is_online(claims.sub) {
        let visible_presence = visible_presence_from_preference(status).to_string();
        let status_message =
            StatusMessage::current(user.status_text.clone(), user.status_expires_at)
                .filter(|_| visible_presence != "offline");
        crate::ws::publish_event(
            &state,
            WsEvent::PresenceUpdate {
                user_id: claims.sub,
                status: visible_presence,
                status_message,
            },
        )
        .await;
    }

    Ok(Json(UserPublic::from(user)))
}

const MAX_STATUS_MESSAGE_SECS: i64 = 7 * 24 * 60 * 60;

/// Tells related users about a changed profile, with the presence they may see.
async fn publish_profile(state: &Arc<AppState>, user: &UserPublic) {
    let visible_status = if state.is_online(user.id) {
        visible_presence_from_preference(&user.status)
    } else {
        "offline"
    };
    crate::ws::publish_event(
        state,
        WsEvent::UserUpdated {
            user: UserBroadcastProfile::for_others(user, visible_status),
        },
    )
    .await;
}

async fn remove_unused_images<const N: usize>(state: &AppState, images: [&Option<StoredImage>; N]) {
    for stored in images.into_iter().flatten() {
        if let Err(error) = state
            .attachment_service
            .delete_file_by_storage_key(&stored.key)
            .await
        {
            tracing::warn!(error = %error, "Failed to remove an unused profile image");
        }
    }
}

/// PATCH /api/auth/profile
pub(super) async fn update_profile(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<UpdateProfileRequest>,
) -> Result<Json<UserPublic>, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:profile:{}", claims.sub),
        12,
        Duration::from_secs(60),
        "Too many profile update attempts. Please wait and try again.",
    )
    .await?;

    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("User not found".into()))?;

    // Only what the request names is written: storing an image takes a while, and another request
    // may save something else meanwhile.
    let mut next_username = None;

    if let Some(raw_username) = body.username {
        let username = raw_username.trim();
        if username != user.username {
            // Enforce at most one username change per 7 days.
            if let Some(changed_at) = user.username_changed_at {
                let since = crate::timestamp::Timestamp::now() - changed_at;
                if since.whole_days() < 7 {
                    return Err(AppError::Validation(
                        "You can only change your username once every 7 days. Please try again later.".into(),
                    ));
                }
            }
            // A new spelling of one's own name stays possible, also for a reserved one.
            let validated = if username.eq_ignore_ascii_case(&user.username) {
                validate_username(username)
            } else {
                validate_chosen_username(username)
            };
            validated.map_err(|message| AppError::Validation(message.into()))?;
            let taken = sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM users WHERE lower(username) = lower($1) AND id <> $2",
            )
            .bind(username)
            .bind(claims.sub)
            .fetch_one(&state.db)
            .await?;
            if taken > 0 {
                return Err(AppError::Validation(
                    "That username is already taken".into(),
                ));
            }
            next_username = Some(username.to_string());
        }
    }

    let clear_avatar = body.clear_avatar.unwrap_or(false);
    let mut next_avatar = match body.avatar_url {
        Some(url) if !clear_avatar => Some(validate_profile_avatar_url(&url)?),
        _ => None,
    };

    let clear_banner = body.clear_banner.unwrap_or(false);
    let next_banner = match body.banner {
        Some(banner) if !clear_banner => Some(validate_profile_banner(&banner)?),
        _ => None,
    };

    let next_dm_privacy = body.dm_privacy.map(|value| value.trim().to_lowercase());
    if next_dm_privacy
        .as_deref()
        .is_some_and(|value| !matches!(value, "everyone" | "friends"))
    {
        return Err(AppError::Validation(
            "DM privacy must be one of: everyone, friends".into(),
        ));
    }

    let next_about_me = body
        .about_me
        .map(|about_me| validate_profile_text(about_me, "About me", 190))
        .transpose()?;

    let status_changed = body.status_text.is_some();
    let next_status_text = body
        .status_text
        .map(|text| validate_profile_text(text.replace('\n', " "), "Status message", 80))
        .transpose()?
        .filter(|text| !text.is_empty());
    let next_status_duration = body
        .status_duration_secs
        .filter(|_| next_status_text.is_some());
    if next_status_duration.is_some_and(|secs| !(60..=MAX_STATUS_MESSAGE_SECS).contains(&secs)) {
        return Err(AppError::Validation(
            "A status message can last from one minute to seven days".into(),
        ));
    }

    let avatar_changed = clear_avatar || next_avatar.is_some();
    let new_avatar_file = match next_avatar.as_deref() {
        Some(url) if url.starts_with("data:") => {
            Some(store_profile_image(&state.attachment_service, "avatar", url).await?)
        }
        _ => None,
    };
    if let Some(stored) = &new_avatar_file {
        next_avatar = Some(stored.avatar_url());
    }
    let banner_changed = clear_banner || next_banner.is_some();
    let new_banner_file = match next_banner.as_deref() {
        Some(banner) => {
            match store_profile_image(&state.attachment_service, "banner", banner).await {
                Ok(stored) => Some(stored),
                Err(error) => {
                    remove_unused_images(&state, [&new_avatar_file]).await;
                    return Err(error);
                }
            }
        }
        None => None,
    };

    let saved: Result<(User, Vec<String>), AppError> = async {
        let mut tx = state.db.begin().await?;
        let (previous_avatar_key, previous_banner_key): (Option<String>, Option<String>) =
            sqlx::query_as(
                "SELECT avatar_file_key, banner_file_key FROM users WHERE id = $1 FOR UPDATE",
            )
            .bind(claims.sub)
            .fetch_one(&mut *tx)
            .await?;
        let updated = sqlx::query_as::<_, User>(
            r#"UPDATE users
                SET avatar_url = CASE WHEN $7 THEN $1 ELSE avatar_url END,
                    dm_privacy = COALESCE($2, dm_privacy),
                    username = COALESCE($3, username),
                    about_me = COALESCE($4, about_me),
                    username_changed_at = CASE WHEN $6 THEN NOW() ELSE username_changed_at END,
                    avatar_file_backend = CASE WHEN $7 THEN $8 ELSE avatar_file_backend END,
                    avatar_file_key = CASE WHEN $7 THEN $9 ELSE avatar_file_key END,
                    banner_version = CASE WHEN $10 THEN $11 ELSE banner_version END,
                    banner_file_backend = CASE WHEN $10 THEN $12 ELSE banner_file_backend END,
                    banner_file_key = CASE WHEN $10 THEN $13 ELSE banner_file_key END,
                    status_text = CASE WHEN $14 THEN $15 ELSE status_text END,
                    status_expires_at = CASE WHEN $14
                        THEN NOW() + make_interval(secs => $16::DOUBLE PRECISION)
                        ELSE status_expires_at END
                WHERE id = $5
               RETURNING *"#,
        )
        .bind(next_avatar)
        .bind(next_dm_privacy)
        .bind(&next_username)
        .bind(next_about_me)
        .bind(claims.sub)
        .bind(next_username.is_some())
        .bind(avatar_changed)
        .bind(new_avatar_file.as_ref().map(|stored| stored.backend))
        .bind(new_avatar_file.as_ref().map(|stored| stored.key.as_str()))
        .bind(banner_changed)
        .bind(
            new_banner_file
                .as_ref()
                .map(|stored| stored.version.as_str()),
        )
        .bind(new_banner_file.as_ref().map(|stored| stored.backend))
        .bind(new_banner_file.as_ref().map(|stored| stored.key.as_str()))
        .bind(status_changed)
        .bind(next_status_text)
        .bind(next_status_duration)
        .fetch_one(&mut *tx)
        .await
        .map_err(|error| match error {
            // Two requests can pass the check above for the same name; the unique index decides.
            sqlx::Error::Database(database) if database.is_unique_violation() => {
                AppError::Validation("That username is already taken".into())
            }
            other => other.into(),
        })?;
        let replaced_files: Vec<String> = previous_avatar_key
            .filter(|_| avatar_changed)
            .into_iter()
            .chain(previous_banner_key.filter(|_| banner_changed))
            .collect();
        queue_file_deletions(&mut tx, &replaced_files).await?;
        tx.commit().await?;
        Ok((updated, replaced_files))
    }
    .await;
    let (updated, replaced_files) = match saved {
        Ok(saved) => saved,
        Err(error) => {
            // The new images were written before the transaction; nothing refers to them now.
            remove_unused_images(&state, [&new_avatar_file, &new_banner_file]).await;
            return Err(error);
        }
    };
    delete_queued_files(&state.db, &state.attachment_service, &replaced_files).await;

    let public_user = UserPublic::from(updated);
    publish_profile(&state, &public_user).await;

    Ok(Json(public_user))
}

/// POST /api/auth/email/request-verification
pub(super) async fn request_email_verification(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<RequestEmailVerificationRequest>,
) -> Result<Json<UserPublic>, AppError> {
    if !state.email_verification_enabled {
        return Err(feature_disabled(
            "Email verification is disabled because email delivery is not configured",
        ));
    }

    enforce_rate_limit(
        &state.redis,
        format!("auth:email_verification_request:{}", claims.sub),
        5,
        Duration::from_secs(60 * 60),
        "Too many email verification requests. Please try again later.",
    )
    .await?;

    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("User not found".into()))?;

    let requested_email = body.email.unwrap_or_else(|| user.email.clone());
    let next_email = requested_email.trim().to_lowercase();
    if !is_valid_email(&next_email) {
        return Err(AppError::Validation(
            "Email must be a valid format (e.g. user@domain)".into(),
        ));
    }

    let email_changed = next_email != user.email;
    if email_changed {
        // A session alone must not be enough to move the account to another address: that
        // address could then reset the password and take the account over.
        if user.password_hash == "oauth" {
            let now = crate::timestamp::Timestamp::now().timestamp().max(0) as usize;
            if now.saturating_sub(claims.iat) > DATA_EXPORT_REAUTH_MAX_AGE_SECS {
                return Err(AppError::ReauthenticationRequired(
                    "Sign in with Google again before changing your email address".into(),
                ));
            }
        } else {
            let password = body
                .current_password
                .as_deref()
                .filter(|password| !password.is_empty())
                .ok_or_else(|| {
                    AppError::Validation(
                        "Enter your current password to change your email address".into(),
                    )
                })?;
            if !verify_password_async(password, &user.password_hash).await? {
                return Err(wrong_current_password());
            }
        }
        let taken = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM users WHERE lower(email) = lower($1) AND id <> $2",
        )
        .bind(&next_email)
        .bind(claims.sub)
        .fetch_one(&state.db)
        .await?;
        if taken > 0 {
            return Err(AppError::Validation(
                "That email address is already in use".into(),
            ));
        }
    }

    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM email_verification_tokens WHERE user_id = $1")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    if !email_changed && user.email_verified {
        tx.commit().await?;
        return Ok(Json(UserPublic::from(user)));
    }

    let token_plain = Uuid::new_v4().to_string();
    let token_hash = token_hash_base64(&token_plain);
    let expires_at = crate::timestamp::Timestamp::now() + time::Duration::hours(1);

    // The new address only replaces the current one once its link is confirmed; until then
    // it waits in the verification token. Locking the row orders this against anything that
    // ends the session: such a change either waits and then revokes this token, or runs first
    // and no token is created.
    let created = sqlx::query(
        r#"INSERT INTO email_verification_tokens (user_id, email, token_hash, expires_at)
           SELECT id, $2, $3, $4 FROM users WHERE id = $1 AND token_version = $5 FOR UPDATE"#,
    )
    .bind(claims.sub)
    .bind(&next_email)
    .bind(&token_hash)
    .bind(expires_at)
    .bind(claims.ver)
    .execute(&mut *tx)
    .await?;
    if created.rows_affected() == 0 {
        return Err(AppError::Unauthorized);
    }
    tx.commit().await?;
    let updated = user;

    let (Some(host), Some(smtp_user), Some(smtp_pass)) =
        (&state.smtp_host, &state.smtp_user, &state.smtp_password)
    else {
        tracing::warn!("SMTP is not configured! Email verification email not sent.");
        return Err(feature_disabled(
            "Email verification is disabled because email delivery is not configured",
        ));
    };

    let verify_link = format!(
        "{}/verify-email?token={}",
        frontend_base_url(&state),
        token_plain
    );
    let content = EmailContent::new(
        EmailKind::VerifyAddress,
        TextLanguage::from_code(body.language.as_deref()),
        &updated.username,
        &verify_link,
    );
    let account = SmtpAccount {
        host,
        user: smtp_user,
        password: smtp_pass,
    };
    if let Err(e) = send_email(&next_email, content, &account).await {
        tracing::error!("Failed to send email verification email: {}", e);
        let _ = sqlx::query("DELETE FROM email_verification_tokens WHERE user_id = $1")
            .bind(claims.sub)
            .execute(&state.db)
            .await;
        return Err(AppError::Internal(
            "Email verification delivery failed".into(),
        ));
    }

    Ok(Json(UserPublic::from(updated)))
}

/// POST /api/auth/email/confirm
pub(super) async fn confirm_email_verification(
    State(state): State<Arc<AppState>>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(body): Json<ConfirmEmailVerificationRequest>,
) -> Result<Json<ConfirmEmailVerificationResponse>, AppError> {
    if !state.email_verification_enabled {
        return Err(feature_disabled(
            "Email verification is disabled because email delivery is not configured",
        ));
    }

    if let Some(ip) = extract_client_ip(
        &state,
        &headers,
        connect_info.as_ref().map(|Extension(info)| info),
    ) {
        enforce_rate_limit(
            &state.redis,
            format!("auth:email_confirm_ip:{ip}"),
            10,
            Duration::from_secs(60),
            "Too many verification attempts. Please wait and try again.",
        )
        .await?;
    }

    let token = body.token.trim();
    if token.is_empty() {
        return Err(AppError::Validation(
            "Verification token is required".into(),
        ));
    }
    // Verification tokens are UUIDs; anything else cannot match and never reaches the database.
    if Uuid::parse_str(token).is_err() {
        return Err(AppError::Validation(
            "Invalid email verification token".into(),
        ));
    }

    #[derive(sqlx::FromRow)]
    struct EmailVerificationTokenRow {
        user_id: Uuid,
        email: String,
        expires_at: crate::timestamp::Timestamp,
    }

    // Claim the link by deleting it: a concurrent request with the same link waits on the row
    // and then finds nothing, and a revocation either runs first or waits for this transaction.
    let token_hash = token_hash_base64(token);
    let mut tx = state.db.begin().await?;
    let token_row = sqlx::query_as::<_, EmailVerificationTokenRow>(
        r#"DELETE FROM email_verification_tokens WHERE token_hash = $1
           RETURNING user_id, email, expires_at"#,
    )
    .bind(&token_hash)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(row) = token_row else {
        return Err(AppError::Validation(
            "Invalid email verification token".into(),
        ));
    };

    if crate::timestamp::Timestamp::now() > row.expires_at {
        // Keep the deletion: an expired link is spent either way.
        tx.commit().await?;
        return Err(AppError::Validation(
            "Email verification token has expired".into(),
        ));
    }

    let current_email =
        sqlx::query_scalar::<_, String>("SELECT email FROM users WHERE id = $1 FOR UPDATE")
            .bind(row.user_id)
            .fetch_one(&mut *tx)
            .await?;
    let email_changed = !current_email.eq_ignore_ascii_case(&row.email);

    // Another account may have taken the pending address since the link was sent.
    let taken = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM users WHERE lower(email) = lower($1) AND id <> $2",
    )
    .bind(&row.email)
    .bind(row.user_id)
    .fetch_one(&mut *tx)
    .await?;
    if taken > 0 {
        return Err(AppError::Conflict(
            "That email address is already in use".into(),
        ));
    }
    // Moving the account to another address ends its sessions, like a password change.
    let updated = sqlx::query_as::<_, User>(
        r#"UPDATE users
           SET email = $1,
               email_verified = TRUE,
               token_version = token_version + CASE WHEN $3 THEN 1 ELSE 0 END
           WHERE id = $2
           RETURNING *"#,
    )
    .bind(&row.email)
    .bind(row.user_id)
    .bind(email_changed)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(database) if database.is_unique_violation() => {
            AppError::Conflict("That email address is already in use".into())
        }
        _ => AppError::from(error),
    })?;

    if email_changed {
        revoke_pending_account_tokens(&mut tx, row.user_id).await?;
        sessions::forget_all(&mut tx, row.user_id, None).await?;
    }

    tx.commit().await?;

    let public_user = UserPublic::from(updated);
    publish_profile(&state, &public_user).await;

    Ok(Json(ConfirmEmailVerificationResponse {
        message: if email_changed {
            "Your email address has been changed. Please sign in again.".to_string()
        } else {
            "Your email address has been verified.".to_string()
        },
    }))
}

/// POST /api/auth/change-password
pub(super) async fn change_password(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    headers: HeaderMap,
    Json(body): Json<ChangePasswordRequest>,
) -> Result<(HeaderMap, Json<serde_json::Value>), AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("auth:change_password:{}", claims.sub),
        5,
        Duration::from_secs(60 * 60), // max 5 attempts per hour
        "Too many password change attempts. Please wait.",
    )
    .await?;

    if body.new_password.len() < 8 {
        return Err(AppError::Validation(
            "New password must be at least 8 characters".into(),
        ));
    }
    ensure_password_within_limit(&body.new_password)?;

    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("User not found".into()))?;

    if !verify_password_async(&body.old_password, &user.password_hash).await? {
        return Err(wrong_current_password());
    }

    let password_hash = hash_password_async(&body.new_password).await?;

    let mut tx = state.db.begin().await?;
    sqlx::query(
        "UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2",
    )
    .bind(&password_hash)
    .bind(claims.sub)
    .execute(&mut *tx)
    .await?;
    revoke_pending_account_tokens(&mut tx, claims.sub).await?;
    sessions::forget_all(&mut tx, claims.sub, None).await?;
    tx.commit().await?;
    crate::ws::recheck_user_sessions(&state, claims.sub);

    // Invalidate the current token if it can be extracted
    if let Some(token) = crate::middleware::auth::token_from_request(&headers, &state.cookie_name) {
        crate::services::jwt_blacklist::blacklist_until_exp(&state.redis, &token, claims.exp)
            .await
            .map_err(|e| AppError::Internal(format!("Failed to revoke JWT token: {e}")))?;
    }

    let out_headers = clear_auth_cookie_header(&state);
    Ok((
        out_headers,
        Json(serde_json::json!({ "message": "Password changed successfully" })),
    ))
}
