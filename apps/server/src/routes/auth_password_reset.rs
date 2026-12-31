//! Forgotten-password email and password reset.
use super::*;
use crate::services::email::{send_email, SmtpAccount};
use crate::services::email_content::{EmailContent, EmailKind};

/// POST /api/auth/forgot-password
pub(super) async fn forgot_password(
    State(state): State<Arc<AppState>>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(body): Json<ForgotPasswordRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    if !state.password_reset_enabled {
        return Err(feature_disabled(
            "Password reset is disabled because email delivery is not configured",
        ));
    }

    let email = body.email.trim().to_lowercase();
    let client_ip = extract_client_ip(
        &state,
        &headers,
        connect_info.as_ref().map(|Extension(info)| info),
    );
    let generic_ok = || {
        Json(
            serde_json::json!({ "message": "If an account with that email exists, we have sent a password reset link." }),
        )
    };

    // 1) IP-based rate limit to reduce brute-force / flood attempts.
    if let Some(ip) = client_ip.as_deref() {
        enforce_rate_limit(
            &state.redis,
            format!("auth:forgot_password_ip:{ip}"),
            10,
            Duration::from_secs(60), // max 10 attempts per minute per IP
            "Too many password reset requests. Please check your email or try again later.",
        )
        .await?;
    }

    // No account can have a malformed email; answer as usual without touching Redis.
    if email.len() > MAX_EMAIL_LEN || !is_valid_email(&email) {
        return Ok(generic_ok());
    }

    // 2) Per-email rate limit.
    enforce_rate_limit(
        &state.redis,
        format!("auth:forgot_password:{}", email),
        3,
        Duration::from_secs(3600), // max 3 attempts per hour
        "Too many password reset requests. Please check your email or try again later.",
    )
    .await?;

    // Looking the account up and emailing it happen after the answer, so neither the text nor
    // the time of the answer tells whether the address has an account.
    let language = TextLanguage::from_code(body.language.as_deref());
    tokio::spawn(async move {
        if let Err(error) = send_password_reset(&state, &email, language).await {
            tracing::error!("Failed to send password reset email: {error}");
        }
    });

    Ok(generic_ok())
}

/// Emails a new reset link when an active account has this address.
async fn send_password_reset(
    state: &AppState,
    email: &str,
    language: TextLanguage,
) -> Result<(), AppError> {
    #[derive(sqlx::FromRow)]
    struct ResetCandidate {
        id: Uuid,
        email: String,
        username: String,
    }

    // A disabled account gets no reset email: it could not sign in with a new password anyway.
    let Some(user) = sqlx::query_as::<_, ResetCandidate>(
        "SELECT id, email, username FROM users WHERE lower(email) = $1 AND disabled_at IS NULL",
    )
    .bind(email)
    .fetch_optional(&state.db)
    .await?
    else {
        return Ok(());
    };

    let token_plain = Uuid::new_v4().to_string();
    let token_hash = token_hash_base64(&token_plain);
    let expires_at = crate::timestamp::Timestamp::now() + time::Duration::hours(1);

    // An account has one token at a time; two requests at once must not collide on it.
    sqlx::query(
        r#"INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)
           ON CONFLICT (user_id) DO UPDATE
           SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = NOW()"#,
    )
    .bind(user.id)
    .bind(&token_hash)
    .bind(expires_at)
    .execute(&state.db)
    .await?;

    let (Some(host), Some(smtp_user), Some(smtp_pass)) =
        (&state.smtp_host, &state.smtp_user, &state.smtp_password)
    else {
        tracing::warn!("SMTP is not configured! Password reset email not sent.");
        return Ok(());
    };
    let reset_link = format!(
        "{}/reset-password?token={token_plain}",
        frontend_base_url(state)
    );
    let content = EmailContent::new(
        EmailKind::ResetPassword,
        language,
        &user.username,
        &reset_link,
    );
    let account = SmtpAccount {
        host,
        user: smtp_user,
        password: smtp_pass,
    };
    send_email(&user.email, content, &account).await
}

/// POST /api/auth/reset-password
pub(super) async fn reset_password(
    State(state): State<Arc<AppState>>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(body): Json<ResetPasswordRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    if !state.password_reset_enabled {
        return Err(feature_disabled(
            "Password reset is disabled because email delivery is not configured",
        ));
    }

    let client_ip = extract_client_ip(
        &state,
        &headers,
        connect_info.as_ref().map(|Extension(info)| info),
    );
    if let Some(ip) = client_ip.as_deref() {
        enforce_rate_limit(
            &state.redis,
            format!("auth:reset_password_ip:{ip}"),
            10,
            Duration::from_secs(60),
            "Too many password reset attempts. Please wait and try again.",
        )
        .await?;
    }

    // Reset tokens are UUIDs; anything else cannot match and never reaches Redis.
    if body.token.len() != 36 || Uuid::parse_str(&body.token).is_err() {
        return Err(AppError::Validation("Invalid password reset token".into()));
    }

    enforce_rate_limit(
        &state.redis,
        format!("auth:reset_password_attempt:{}", body.token), // limit attempts per token to prevent brute force
        5,
        Duration::from_secs(3600),
        "Too many password reset attempts. Please request a new token.",
    )
    .await?;

    if body.new_password.len() < 8 {
        return Err(AppError::Validation(
            "New password must be at least 8 characters".into(),
        ));
    }
    ensure_password_within_limit(&body.new_password)?;

    let mut hasher = Sha256::new();
    hasher.update(body.token.as_bytes());
    let token_hash = BASE64.encode(hasher.finalize());

    #[derive(sqlx::FromRow)]
    struct TokenRow {
        user_id: Uuid,
        expires_at: crate::timestamp::Timestamp,
    }

    let password_hash = hash_password_async(&body.new_password).await?;

    // Claim the token by deleting it: a concurrent request with the same token waits on the
    // row and then finds nothing, so each token resets the password at most once.
    let mut tx = state.db.begin().await?;
    let token_row = sqlx::query_as::<_, TokenRow>(
        "DELETE FROM password_reset_tokens WHERE token_hash = $1 RETURNING user_id, expires_at",
    )
    .bind(&token_hash)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(row) = token_row else {
        return Err(AppError::Validation("Invalid password reset token".into()));
    };
    if crate::timestamp::Timestamp::now() > row.expires_at {
        // Keep the deletion: an expired token is spent either way.
        tx.commit().await?;
        return Err(AppError::Validation(
            "Password reset token has expired".into(),
        ));
    }

    sqlx::query(
        "UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2",
    )
    .bind(&password_hash)
    .bind(row.user_id)
    .execute(&mut *tx)
    .await?;
    revoke_pending_account_tokens(&mut tx, row.user_id).await?;
    sessions::forget_all(&mut tx, row.user_id, None).await?;
    tx.commit().await?;
    crate::ws::recheck_user_sessions(&state, row.user_id);

    Ok(Json(
        serde_json::json!({ "message": "Password has been successfully reset. You can now log in." }),
    ))
}
