use axum::{
    extract::{Request, State},
    http::header,
    middleware::Next,
    response::Response,
};
use jsonwebtoken::{decode, Algorithm, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

use crate::{
    errors::AppError,
    services::bots::{authenticate_bot, is_bot_token},
    AppState,
};

/// JWT claims stored in the token.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Claims {
    pub sub: Uuid, // user id
    pub username: String,
    pub exp: usize, // expiration timestamp
    pub iat: usize, // issued at
    #[serde(default)]
    pub ver: i64, // token version snapshot
    /// Random id of this sign-in; tokens issued before v0.4.6 have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jti: Option<String>,
    /// Set for bot tokens only; a JWT can never carry it.
    #[serde(skip)]
    pub is_bot: bool,
}

/// Extract JWT from Cookie header (e.g. "voxpery_token=eyJ..."). Supports cookie-based auth for web.
fn token_from_cookie<'a>(headers: &'a axum::http::HeaderMap, cookie_name: &str) -> Option<&'a str> {
    let cookie_header = headers.get(header::COOKIE).and_then(|v| v.to_str().ok())?;
    let prefix = format!("{}=", cookie_name);
    for part in cookie_header.split(';').map(str::trim) {
        if part.starts_with(&prefix) {
            let value = part.strip_prefix(&prefix).unwrap_or_default().trim();
            if !value.is_empty() {
                return Some(value);
            }
        }
    }
    None
}

/// Returns JWT from Authorization Bearer or from cookie. Used by require_auth and WebSocket upgrade.
pub(crate) fn token_from_request(
    headers: &axum::http::HeaderMap,
    cookie_name: &str,
) -> Option<String> {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|s| !s.is_empty());
    bearer
        .map(ToString::to_string)
        .or_else(|| token_from_cookie(headers, cookie_name).map(ToString::to_string))
}

pub(crate) async fn claims_match_current_token_version(
    db: &sqlx::PgPool,
    user_id: Uuid,
    token_version: i64,
) -> Result<bool, sqlx::Error> {
    // A disabled account has no valid session, whatever its token says.
    let current = sqlx::query_scalar::<_, i64>(
        "SELECT token_version FROM users WHERE id = $1 AND disabled_at IS NULL",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    Ok(matches!(current, Some(v) if v == token_version))
}

/// Checks the signature and the logout blacklist. A Redis failure is reported as
/// `ServiceUnavailable`, never as `Unauthorized`: access is still refused, but the client
/// must not take an outage for a signed-out session.
pub(crate) async fn authenticate_token(state: &AppState, token: &str) -> Result<Claims, AppError> {
    // The signature comes first: an unsigned string must not cost a Redis lookup.
    let key = DecodingKey::from_secret(state.jwt_secret.as_bytes())
        .map_err(|_| AppError::Unauthorized)?;
    let claims = decode::<Claims>(token, &key, &Validation::new(Algorithm::HS256))
        .map_err(|_| AppError::Unauthorized)?
        .claims;

    match crate::services::jwt_blacklist::is_blacklisted(&state.redis, token).await {
        Ok(true) => return Err(AppError::Unauthorized),
        Ok(false) => {}
        Err(e) => {
            tracing::warn!("Redis JWT blacklist check failed: {}", e);
            return Err(AppError::ServiceUnavailable);
        }
    }

    Ok(claims)
}

/// [`authenticate_token`] plus the token-version check against the account.
pub(crate) async fn authenticate_session_token(
    state: &AppState,
    token: &str,
) -> Result<Claims, AppError> {
    let claims = authenticate_token(state, token).await?;
    let version_ok = claims_match_current_token_version(&state.db, claims.sub, claims.ver)
        .await
        .map_err(|e| {
            tracing::warn!("Token version check failed: {}", e);
            AppError::ServiceUnavailable
        })?;
    if !version_ok {
        return Err(AppError::Unauthorized);
    }
    Ok(claims)
}

/// Middleware that validates the JWT and injects Claims into request extensions.
/// Accepts token from Authorization Bearer (desktop) or from httpOnly cookie (web).
pub async fn require_auth(
    State(state): State<Arc<AppState>>,
    mut req: Request,
    next: Next,
) -> Result<Response, AppError> {
    let token =
        token_from_request(req.headers(), &state.cookie_name).ok_or(AppError::Unauthorized)?;
    let claims = authenticate_session_token(&state, &token).await?;
    req.extensions_mut().insert(claims);
    Ok(next.run(req).await)
}

/// Authenticates the request and rejects users whose legal-document acknowledgement is stale,
/// or whose email address is unverified while the server requires verification.
pub async fn require_auth_and_current_legal_consent(
    State(state): State<Arc<AppState>>,
    req: Request,
    next: Next,
) -> Result<Response, AppError> {
    authenticate_with_legal_consent(&state, req, next, true).await
}

/// Like [`require_auth_and_current_legal_consent`] for the account's own routes (verification,
/// password, data export, deletion), which stay usable before the email address is verified.
pub async fn require_auth_and_current_legal_consent_unverified_ok(
    State(state): State<Arc<AppState>>,
    req: Request,
    next: Next,
) -> Result<Response, AppError> {
    authenticate_with_legal_consent(&state, req, next, false).await
}

/// Like [`require_auth_and_current_legal_consent`], but also accepts a bot token. Opt-in: a bot
/// reaches only the routes behind this layer. Its owner accepted the legal documents.
pub async fn require_member_or_bot(
    State(state): State<Arc<AppState>>,
    mut req: Request,
    next: Next,
) -> Result<Response, AppError> {
    let bot_token =
        token_from_request(req.headers(), &state.cookie_name).filter(|token| is_bot_token(token));
    let Some(token) = bot_token else {
        return authenticate_with_legal_consent(&state, req, next, true).await;
    };
    let bot = authenticate_bot(&state.db, &token)
        .await
        .map_err(|e| {
            tracing::warn!("Bot token check failed: {}", e);
            AppError::ServiceUnavailable
        })?
        .ok_or(AppError::Unauthorized)?;
    req.extensions_mut().insert(bot.claims());
    Ok(next.run(req).await)
}

async fn authenticate_with_legal_consent(
    state: &AppState,
    mut req: Request,
    next: Next,
    require_verified_email: bool,
) -> Result<Response, AppError> {
    let token =
        token_from_request(req.headers(), &state.cookie_name).ok_or(AppError::Unauthorized)?;
    let claims = authenticate_token(state, &token).await?;
    let Some(account) =
        crate::services::privacy::session_account(&state.db, claims.sub, claims.ver)
            .await
            .map_err(|e| {
                tracing::warn!("Session account check failed: {}", e);
                AppError::ServiceUnavailable
            })?
    else {
        return Err(AppError::Unauthorized);
    };
    if !account.legal_consent_current {
        return Err(AppError::LegalConsentRequired);
    }
    if require_verified_email && state.email_verification_required && !account.email_verified {
        return Err(AppError::EmailVerificationRequired);
    }

    req.extensions_mut().insert(claims);
    Ok(next.run(req).await)
}
