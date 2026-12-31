use axum::{
    body::Body,
    extract::{ConnectInfo, DefaultBodyLimit, Query, State},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    middleware,
    response::{Html, IntoResponse, Redirect, Response},
    routing::{delete, get, patch, post},
    Extension, Json, Router,
};
use base64::{
    engine::general_purpose::{STANDARD as BASE64, URL_SAFE_NO_PAD as BASE64URL},
    Engine,
};
use redis::AsyncCommands;
use sha2::{Digest, Sha256};
use std::io::{Cursor, Write};
use std::net::SocketAddr;
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{
        require_auth, require_auth_and_current_legal_consent_unverified_ok, token_from_request,
        Claims,
    },
    models::{
        AuthResponse, ForgotPasswordRequest, LoginRequest, RegisterRequest, ResetPasswordRequest,
        StatusMessage, User, UserBroadcastProfile, UserPublic,
    },
    services::auth::{
        ensure_password_within_limit, hash_password, hash_password_async,
        revoke_pending_account_tokens, run_password_work, verify_password, verify_password_async,
    },
    services::avatar_images::{validate_profile_avatar_url, validate_profile_banner},
    services::client_ip::resolve_client_ip,
    services::html_text::escape_html,
    services::privacy::{
        current_kvkk_notice_version, current_privacy_notice_version, current_terms_version,
        legal_documents, outdated_legal_documents, outdated_legal_documents_sql,
        record_privacy_event, validate_current_legal_documents, OutdatedLegalDocuments,
        DATA_EXPORT_MAX_ARCHIVE_BYTES, DATA_EXPORT_MESSAGE_LIMIT, DATA_EXPORT_REAUTH_MAX_AGE_SECS,
    },
    services::rate_limit::{
        decrement_fixed_window_counter, enforce_rate_limit, increment_fixed_window_counter,
        read_fixed_window_counter,
    },
    services::registration::{
        self, is_valid_email, validate_username, NewAccount, PasswordSignup, MAX_EMAIL_LEN,
        RESERVED_SYSTEM_EMAIL_DOMAIN,
    },
    services::server_membership,
    services::sessions::{self, Device},
    services::text_language::TextLanguage,
    ws::WsEvent,
    AppState,
};

#[path = "captcha_frame.rs"]
mod captcha_frame;
#[path = "desktop_registration.rs"]
mod desktop_registration;
#[path = "google_registration.rs"]
mod google_registration;
#[path = "registration_page_texts.rs"]
mod registration_page_texts;
#[path = "registration_pages.rs"]
mod registration_pages;

#[path = "auth_sign_in.rs"]
mod sign_in;
use sign_in::*;
#[path = "auth_two_step.rs"]
mod two_step;
use two_step::*;
#[path = "auth_sessions.rs"]
mod account_sessions;
use account_sessions::*;
#[path = "auth_oauth.rs"]
mod oauth;
use oauth::*;
#[path = "auth_account.rs"]
mod account;
use account::*;
#[path = "auth_account_data.rs"]
mod account_data;
use account_data::*;
#[path = "auth_password_reset.rs"]
mod password_reset;
use password_reset::*;

/// Build Set-Cookie value for auth token (httpOnly, SameSite=Lax; Secure when configured).
fn auth_cookie_header(state: &AppState, token: &str) -> HeaderMap {
    let max_age = state.jwt_expiration.max(0) as usize;
    let mut cookie = format!(
        "{}={}; HttpOnly; Path=/; SameSite=Lax; Max-Age={}",
        state.cookie_name, token, max_age
    );
    if state.cookie_secure {
        cookie.push_str("; Secure");
    }
    let mut headers = HeaderMap::new();
    if let Ok(v) = HeaderValue::from_str(&cookie) {
        headers.insert(header::SET_COOKIE, v);
    }
    headers
}

static DUMMY_PASSWORD_HASH: LazyLock<String> = LazyLock::new(|| {
    let dummy_password = Uuid::new_v4().to_string();
    hash_password(&dummy_password).expect("dummy Argon2 hash should be generated successfully")
});

/// Build Set-Cookie value to clear auth cookie.
fn clear_auth_cookie_header(state: &AppState) -> HeaderMap {
    let mut cookie = format!(
        "{}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0",
        state.cookie_name
    );
    if state.cookie_secure {
        cookie.push_str("; Secure");
    }
    let mut headers = HeaderMap::new();
    if let Ok(v) = HeaderValue::from_str(&cookie) {
        headers.insert(header::SET_COOKIE, v);
    }
    headers
}

/// A signed-in user mistyped their password. Not a `401`: that would tell the client that the
/// session has ended.
fn wrong_current_password() -> AppError {
    AppError::Forbidden("Current password is incorrect".into())
}

fn feature_disabled(message: &str) -> AppError {
    AppError::FeatureDisabled(message.to_string())
}

fn append_query_param(path: &str, key: &str, value: &str) -> String {
    let (base, fragment) = match path.split_once('#') {
        Some((before, after)) => (before, Some(after)),
        None => (path, None),
    };
    let separator = if base.contains('?') { '&' } else { '?' };
    let mut out = format!(
        "{}{}{}={}",
        base,
        separator,
        key,
        urlencoding::encode(value)
    );
    if let Some(fragment) = fragment {
        out.push('#');
        out.push_str(fragment);
    }
    out
}

fn javascript_string_literal(value: &str) -> String {
    serde_json::to_string(value)
        .unwrap_or_else(|_| "\"voxpery://auth/\"".to_string())
        .replace('&', "\\u0026")
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
}

fn visible_presence_from_preference(status: &str) -> &'static str {
    match status.to_ascii_lowercase().as_str() {
        "dnd" => "dnd",
        "invisible" | "offline" => "offline",
        _ => "online",
    }
}

fn extract_client_ip(
    state: &AppState,
    headers: &HeaderMap,
    connect_info: Option<&ConnectInfo<SocketAddr>>,
) -> Option<String> {
    resolve_client_ip(
        headers,
        connect_info.map(|info| info.ip()),
        &state.trusted_proxies,
    )
}

async fn perform_dummy_password_verification(password: &str) -> Result<(), AppError> {
    let password = password.to_string();
    run_password_work(move || {
        let _ = verify_password(&password, DUMMY_PASSWORD_HASH.as_str())?;
        Ok(())
    })
    .await
}

/// Domain of the internal account that keeps deleted users' servers and history; no user
/// account may use an address in it.
fn frontend_base_url(state: &AppState) -> String {
    if let Some(frontend_url) = state.frontend_url.as_deref() {
        return frontend_url.trim_end_matches('/').to_string();
    }

    state
        .cors_origins
        .iter()
        .find(|origin| origin.starts_with("http://") || origin.starts_with("https://"))
        .cloned()
        .map(|origin| origin.trim_end_matches('/').to_string())
        .unwrap_or_else(|| "http://localhost:5173".to_string())
}

fn validate_profile_text(
    value: String,
    field_name: &str,
    max_chars: usize,
) -> Result<String, AppError> {
    let normalized = value.trim().to_string();
    if normalized.chars().count() > max_chars {
        return Err(AppError::Validation(format!(
            "{field_name} must be {max_chars} characters or fewer"
        )));
    }
    if normalized.chars().any(|ch| ch.is_control() && ch != '\n') {
        return Err(AppError::Validation(format!(
            "{field_name} cannot contain control characters"
        )));
    }
    Ok(normalized)
}

fn token_hash_base64(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    BASE64.encode(hasher.finalize())
}

fn constant_time_eq(left: &str, right: &str) -> bool {
    let left = left.as_bytes();
    let right = right.as_bytes();
    let max_len = left.len().max(right.len());
    let mut diff = left.len() ^ right.len();

    for i in 0..max_len {
        let left_byte = left.get(i).copied().unwrap_or(0);
        let right_byte = right.get(i).copied().unwrap_or(0);
        diff |= (left_byte ^ right_byte) as usize;
    }

    diff == 0
}

fn redact_email_for_log(email: &str) -> String {
    let Some((local, domain)) = email.split_once('@') else {
        return "[redacted-email]".to_string();
    };
    let first = local.chars().next().unwrap_or('*');
    format!("{}***@{}", first, domain)
}

/// How many times the failures one address may cause are accepted for an account from all
/// addresses together. One address alone can never use this up, so somebody who knows a username
/// cannot shut its owner out; guessing from many addresses is still slowed down.
const LOGIN_FAILURE_SHARED_FACTOR: i64 = 10;

/// Checking a password is expensive on purpose, so an address may not send any number of logins,
/// right or wrong. The limit is this many times the failures it may cause: people who share an
/// address (a school, an office, a mobile network) sign in without holding each other up.
const LOGIN_REQUESTS_PER_IP_FACTOR: usize = 10;

fn login_failure_user_key(identifier: &str) -> String {
    crate::services::rate_limit::bounded_redis_key("auth:login_fail:user", identifier)
}

/// Failures against an account share one counter, whichever of its identifiers was typed.
/// Kept apart from `login_failure_user_key`, whose value is whatever the client sends.
fn login_failure_account_key(user_id: Uuid) -> String {
    format!("auth:login_fail:account:{user_id}")
}

/// Failures against one account from one address, under the account's shared counter.
fn login_failure_pair_key(user_key: &str, client_ip: Option<&str>) -> String {
    format!("{user_key}:from:{}", client_ip.unwrap_or("unknown"))
}

fn login_failure_ip_key(ip: &str) -> String {
    format!("auth:login_fail:ip:{ip}")
}

/// Refuses the login while a counter is full. Otherwise it counts as a failure of its address
/// until `clear_login_failures` takes that back.
async fn ensure_login_not_temporarily_locked(
    state: &Arc<AppState>,
    user_key: &str,
    client_ip: Option<&str>,
) -> Result<(), AppError> {
    let mut conn = state
        .redis
        .connection()
        .await
        .map_err(|e| AppError::Internal(format!("Redis connection failed: {e}")))?;

    // Reading also restores a missing expiry: a counter past the limit is never incremented
    // again, so without this a counter that lost its expiry would lock the login for good.
    let window = Duration::from_secs(state.login_failure_window_secs);
    let max_failures = state.login_failure_max_attempts as i64;
    let pair_key = login_failure_pair_key(user_key, client_ip);
    let pair_failures = read_fixed_window_counter(&mut conn, &pair_key, window)
        .await
        .unwrap_or(0);
    let shared_failures = read_fixed_window_counter(&mut conn, user_key, window)
        .await
        .unwrap_or(0);
    if pair_failures >= max_failures
        || shared_failures >= max_failures.saturating_mul(LOGIN_FAILURE_SHARED_FACTOR)
    {
        return Err(AppError::TooManyRequests(
            "Too many login attempts. Please wait and try again.".into(),
        ));
    }

    if let Some(ip) = client_ip {
        // Counted before the password is checked and given back when it was right, so guesses sent
        // at the same moment cannot all pass before the first one is recorded.
        let attempts = increment_fixed_window_counter(&mut conn, &login_failure_ip_key(ip), window)
            .await
            .map_err(|e| AppError::Internal(format!("Redis increment failed: {e}")))?;
        if attempts > state.login_failure_ip_max_attempts as i64 {
            return Err(AppError::TooManyRequests(
                "Too many login attempts. Please wait and try again.".into(),
            ));
        }
    }

    Ok(())
}

/// The address was already counted by `ensure_login_not_temporarily_locked`.
async fn record_login_failure(
    state: &Arc<AppState>,
    user_key: &str,
    client_ip: Option<&str>,
) -> Result<(), AppError> {
    let mut conn = state
        .redis
        .connection()
        .await
        .map_err(|e| AppError::Internal(format!("Redis connection failed: {e}")))?;

    let window = Duration::from_secs(state.login_failure_window_secs);
    let pair_key = login_failure_pair_key(user_key, client_ip);
    for key in [pair_key.as_str(), user_key] {
        increment_fixed_window_counter(&mut conn, key, window)
            .await
            .map_err(|e| AppError::Internal(format!("Redis increment failed: {e}")))?;
    }

    Ok(())
}

/// Forgets the failures against this account from the address that just signed in, and no longer
/// counts this login as a failure of the address. The other failures of the address and the
/// account's shared counter stay: signing in to one account must not give anybody a fresh set of
/// guesses at the others.
async fn clear_login_failures(
    state: &Arc<AppState>,
    user_key: &str,
    client_ip: Option<&str>,
) -> Result<(), AppError> {
    let mut conn = state
        .redis
        .connection()
        .await
        .map_err(|e| AppError::Internal(format!("Redis connection failed: {e}")))?;

    let _: i64 = conn
        .del(login_failure_pair_key(user_key, client_ip))
        .await
        .map_err(|e| AppError::Internal(format!("Redis delete failed: {e}")))?;

    if let Some(ip) = client_ip {
        decrement_fixed_window_counter(&mut conn, &login_failure_ip_key(ip))
            .await
            .map_err(|e| AppError::Internal(format!("Redis decrement failed: {e}")))?;
    }

    Ok(())
}

/// Public (unauthenticated) auth requests are small forms; the global limit is for uploads.
const PUBLIC_AUTH_BODY_LIMIT: usize = 64 * 1024;

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    let legal_exempt = Router::new()
        .route("/me", get(get_me))
        .route("/session", get(get_session))
        .route(
            "/legal-consent",
            get(get_legal_consent).post(acknowledge_legal_consent),
        )
        .route_layer(middleware::from_fn_with_state(state.clone(), require_auth));

    let small_requests = Router::new()
        .route("/status", patch(update_status))
        .route("/check-username", get(check_username))
        .route("/set-password", post(set_password))
        .route("/change-password", post(change_password))
        .route(
            "/email/request-verification",
            post(request_email_verification),
        )
        .route("/data-export", post(export_my_data))
        .route("/account", delete(delete_my_account))
        .route("/two-step", get(two_step_status))
        .route("/two-step/setup", post(set_up_two_step))
        .route("/two-step/enable", post(turn_on_two_step))
        .route("/two-step/disable", post(turn_off_two_step))
        .route("/two-step/recovery-codes", post(renew_recovery_codes))
        .route("/sessions", get(list_sessions).delete(end_other_sessions))
        .route("/sessions/{id}", delete(end_session))
        .route("/account/deletion-preview", get(account_deletion_preview))
        .layer(DefaultBodyLimit::max(PUBLIC_AUTH_BODY_LIMIT));

    let protected = small_requests
        .route("/profile", patch(update_profile))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent_unverified_ok,
        ));

    Router::new()
        .route("/register", post(register))
        .route("/login", post(login))
        .route("/login/two-step", post(finish_two_step_sign_in))
        .route("/logout", post(logout))
        .route("/forgot-password", post(forgot_password))
        .route("/reset-password", post(reset_password))
        .route("/google", get(google_oauth_start))
        .route(
            "/google/desktop-exchange",
            post(google_oauth_desktop_exchange),
        )
        .route("/desktop-exchange", post(desktop_auth_exchange))
        .route("/google/callback", get(google_oauth_callback))
        .route("/legal-documents", get(public_legal_documents))
        .route(
            "/google/registration",
            get(google_registration::show).post(google_registration::complete),
        )
        .route(
            "/desktop-registration",
            get(desktop_registration::show).post(desktop_registration::complete),
        )
        .route("/captcha-frame", get(captcha_frame::show))
        .route("/email/confirm", post(confirm_email_verification))
        .layer(DefaultBodyLimit::max(PUBLIC_AUTH_BODY_LIMIT))
        .merge(legal_exempt)
        .merge(protected)
}

/// Tells the members of the server whose invite admitted a new account that it joined.
async fn announce_invited_join(state: &Arc<AppState>, account: &NewAccount) {
    if let Some(server_id) = account.joined_server_id {
        crate::ws::publish_event(
            state,
            WsEvent::MemberJoined {
                server_id,
                user_id: account.user.id,
                username: account.user.username.clone(),
            },
        )
        .await;
    }
}

/// POST /api/auth/register
async fn register(
    State(state): State<Arc<AppState>>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(body): Json<RegisterRequest>,
) -> Result<(HeaderMap, Json<AuthResponse>), AppError> {
    // v0.2.13 clients used one explicit checkbox labelled for both Privacy and KVKK.
    // Preserve that proof during a rolling deploy while newer clients send both fields.
    let kvkk_notice_acknowledged = body
        .kvkk_notice_acknowledged
        .unwrap_or(body.privacy_notice_acknowledged);
    let kvkk_notice_version = body
        .kvkk_notice_version
        .as_deref()
        .unwrap_or(body.privacy_notice_version.as_str());

    validate_current_legal_documents(
        body.terms_accepted,
        body.terms_version.trim(),
        body.privacy_notice_acknowledged,
        body.privacy_notice_version.trim(),
        kvkk_notice_acknowledged,
        kvkk_notice_version.trim(),
    )?;

    let client_ip = extract_client_ip(
        &state,
        &headers,
        connect_info.as_ref().map(|Extension(info)| info),
    );
    let signup = registration::prepare_password_signup(
        &state,
        PasswordSignup {
            username: &body.username,
            email: &body.email,
            password: &body.password,
            captcha_token: body.captcha_token.as_deref(),
            client_ip: client_ip.as_deref(),
            invite_code: body.invite_code.as_deref(),
        },
    )
    .await?;

    // The account and its legal acknowledgement proof are stored atomically.
    let mut tx = state.db.begin().await?;
    let account = registration::insert_password_account(&mut tx, signup).await?;
    tx.commit().await?;
    announce_invited_join(&state, &account).await;
    let user = account.user;

    // Auto-join default Voxpery server
    ensure_default_server_join(&state.db, user.id).await?;

    let token = open_session(&state, &user, Device::from_headers(&headers)).await?;
    Ok(signed_in(&state, token, user))
}

/// Default Voxpery server invite code.
/// Users auto-join this official community server on register/login.
pub(crate) use crate::services::registration::DEFAULT_SERVER_INVITE_CODE;
// Keep in sync with routes/servers.rs seeding.
const PERM_VIEW_SERVER: i64 = 1 << 0;
const PERM_KICK_MEMBERS: i64 = 1 << 4;
const PERM_BAN_MEMBERS: i64 = 1 << 5;
const PERM_VIEW_AUDIT_LOG: i64 = 1 << 6;
const PERM_SEND_MESSAGES: i64 = 1 << 7;
const PERM_MANAGE_MESSAGES: i64 = 1 << 8;
const PERM_MANAGE_PINS: i64 = 1 << 9;
const PERM_CONNECT_VOICE: i64 = 1 << 10;
const PERM_MUTE_MEMBERS: i64 = 1 << 11;
const PERM_DEAFEN_MEMBERS: i64 = 1 << 12;
const PERM_MOVE_MEMBERS: i64 = 1 << 13;
const DEFAULT_COMMUNITY_ONBOARDING_TITLE: &str = "Welcome to the Voxpery Community";
const DEFAULT_COMMUNITY_ONBOARDING_BODY: &str =
    "Start here, say hello, and jump into voice when you are ready.";
const DEFAULT_COMMUNITY_ONBOARDING_TASKS: [&str; 3] = [
    "Send your first message in #general",
    "Join the General voice channel",
    "Explore the open-source project on GitHub",
];

/// Create the default admin user at startup if ADMIN_EMAIL, ADMIN_USERNAME, ADMIN_PASSWORD are all set.
/// If a user with that email already exists, returns their id. Otherwise creates the user and returns the new id.
/// The seeded account is the only one that can own the default Voxpery server.
pub async fn ensure_seed_admin(
    db: &sqlx::PgPool,
    email: &str,
    username: &str,
    password: &str,
) -> Result<Option<Uuid>, AppError> {
    let username = username.trim();
    if let Err(message) = validate_username(username) {
        tracing::error!(
            "Invalid seed admin username: {}. Check your ADMIN_USERNAME env var.",
            message
        );
        return Err(AppError::Validation("Invalid seed admin username".into()));
    }
    let weak_password = crate::is_weak_seed_admin_password(password);
    let existing =
        sqlx::query_as::<_, (Uuid, String)>("SELECT id, password_hash FROM users WHERE email = $1")
            .bind(email)
            .fetch_optional(db)
            .await?;
    if let Some((id, password_hash)) = existing {
        // An account seeded earlier may still have the example password everyone can read.
        if weak_password && verify_password(password, &password_hash).unwrap_or(false) {
            tracing::error!(
                "The seed admin account still uses the weak ADMIN_PASSWORD from .env; sign in and change its password"
            );
        } else {
            tracing::info!("Seed admin user already exists (email), skipping create");
        }
        return Ok(Some(id));
    }
    if weak_password {
        tracing::warn!(
            "ADMIN_PASSWORD is the .env.example placeholder or shorter than 12 characters; the seed admin was not created"
        );
        return Ok(None);
    }
    let password_hash = hash_password(password)?;
    let id = Uuid::new_v4();
    sqlx::query(
        r#"INSERT INTO users (id, username, email, password_hash, status, created_at)
           VALUES ($1, $2, $3, $4, 'online', NOW())"#,
    )
    .bind(id)
    .bind(username)
    .bind(email)
    .bind(&password_hash)
    .execute(db)
    .await?;
    tracing::info!("Seed admin user created");
    Ok(Some(id))
}

/// Create the official Voxpery community server unless it exists, owned by the seeded admin.
/// Runs at startup only: no sign-up or sign-in may decide who owns it.
pub async fn ensure_default_server(db: &sqlx::PgPool, owner_id: Uuid) -> Result<(), AppError> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM servers WHERE invite_code = $1)")
            .bind(DEFAULT_SERVER_INVITE_CODE)
            .fetch_one(db)
            .await?;

    if !exists {
        let server_id = Uuid::new_v4();
        sqlx::query(
            r#"INSERT INTO servers (id, name, icon_url, owner_id, invite_code, created_at)
               VALUES ($1, $2, NULL, $3, $4, NOW())"#,
        )
        .bind(server_id)
        .bind("Voxpery")
        .bind(owner_id)
        .bind(DEFAULT_SERVER_INVITE_CODE)
        .execute(db)
        .await?;

        sqlx::query(
            "INSERT INTO server_members (server_id, user_id, joined_at) VALUES ($1, $2, NOW())",
        )
        .bind(server_id)
        .bind(owner_id)
        .execute(db)
        .await?;

        sqlx::query(
            r#"INSERT INTO channels (id, server_id, name, channel_type, category, position, created_at)
               VALUES ($1, $2, 'general', 'text', 'General', 0, NOW())"#,
        )
        .bind(Uuid::new_v4())
        .bind(server_id)
        .execute(db)
        .await?;

        sqlx::query(
            r#"INSERT INTO channels (id, server_id, name, channel_type, category, position, created_at)
               VALUES ($1, $2, 'General', 'voice', 'General', 1, NOW())"#,
        )
        .bind(Uuid::new_v4())
        .bind(server_id)
        .execute(db)
        .await?;

        sqlx::query(
            r#"INSERT INTO server_channel_categories (server_id, name, position)
               VALUES ($1, 'General', 0)
               ON CONFLICT (server_id, name) DO NOTHING"#,
        )
        .bind(server_id)
        .execute(db)
        .await?;

        // Seed the Moderator role only with a new server. Afterwards the role belongs to the
        // owner: sign-ins must not restore permissions (or a role) the owner removed.
        let moderator_perms = PERM_MANAGE_MESSAGES
            | PERM_MANAGE_PINS
            | PERM_KICK_MEMBERS
            | PERM_BAN_MEMBERS
            | PERM_MUTE_MEMBERS
            | PERM_DEAFEN_MEMBERS
            | PERM_MOVE_MEMBERS
            | PERM_VIEW_AUDIT_LOG;
        sqlx::query(
            r#"INSERT INTO server_roles (id, server_id, name, color, position, permissions)
                   VALUES ($1, $2, 'Moderator', '#5865F2', 0, $3)
                   ON CONFLICT (server_id, LOWER(name)) DO NOTHING"#,
        )
        .bind(Uuid::new_v4())
        .bind(server_id)
        .bind(moderator_perms)
        .execute(db)
        .await?;

        sqlx::query(
            r#"INSERT INTO server_members (server_id, user_id, joined_at)
               SELECT $1, u.id, NOW()
               FROM users u
               WHERE NOT EXISTS (
                   SELECT 1 FROM server_bans b WHERE b.server_id = $1 AND b.user_id = u.id
               )
               ON CONFLICT (server_id, user_id) DO NOTHING"#,
        )
        .bind(server_id)
        .execute(db)
        .await?;
    }

    ensure_default_server_join(db, owner_id).await
}

/// Add the user to the official Voxpery community server, when this installation has one.
/// Called on register/login for every user.
pub async fn ensure_default_server_join(db: &sqlx::PgPool, user_id: Uuid) -> Result<(), AppError> {
    let server_id_opt: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM servers WHERE invite_code = $1")
            .bind(DEFAULT_SERVER_INVITE_CODE)
            .fetch_optional(db)
            .await?;

    if let Some(server_id) = server_id_opt {
        // Ensure default Voxpery server has an "@everyone" baseline role.
        // Baseline member access: can view server, send messages, and connect voice.
        let everyone_perms = PERM_VIEW_SERVER | PERM_SEND_MESSAGES | PERM_CONNECT_VOICE;
        sqlx::query(
            r#"INSERT INTO server_roles (id, server_id, name, color, position, permissions)
                   VALUES ($1, $2, 'Everyone', NULL, 9999, $3)
                   ON CONFLICT (server_id, LOWER(name)) DO NOTHING"#,
        )
        .bind(Uuid::new_v4())
        .bind(server_id)
        .bind(everyone_perms)
        .execute(db)
        .await?;

        ensure_default_onboarding_guide(db, server_id).await?;

        let mut tx = db.begin().await?;
        server_membership::lock_membership(&mut tx, server_id, user_id).await?;
        if !server_membership::is_banned(&mut tx, server_id, user_id).await? {
            server_membership::add_member(&mut tx, server_id, user_id).await?;
        }
        tx.commit().await?;

        // "@everyone" is implicit in permission resolution; no explicit member assignment needed.
    }
    Ok(())
}

async fn ensure_default_onboarding_guide(
    db: &sqlx::PgPool,
    server_id: Uuid,
) -> Result<(), AppError> {
    let recommended_channel_ids: Vec<Uuid> = sqlx::query_scalar(
        r#"SELECT id
           FROM channels
           WHERE server_id = $1
             AND (
               (channel_type = 'text' AND LOWER(name) = 'general')
               OR (channel_type = 'voice' AND LOWER(name) = 'general')
             )
           ORDER BY CASE WHEN channel_type = 'text' THEN 0 ELSE 1 END, position ASC, created_at ASC
           LIMIT 2"#,
    )
    .bind(server_id)
    .fetch_all(db)
    .await?;
    let starter_tasks = DEFAULT_COMMUNITY_ONBOARDING_TASKS
        .iter()
        .map(|task| (*task).to_string())
        .collect::<Vec<_>>();

    sqlx::query(
        r#"INSERT INTO server_onboarding_guides (
               server_id, enabled, title, body, recommended_channel_ids, starter_tasks, updated_at
           )
           VALUES ($1, TRUE, $2, $3, $4, $5, NOW())
           ON CONFLICT (server_id) DO NOTHING"#,
    )
    .bind(server_id)
    .bind(DEFAULT_COMMUNITY_ONBOARDING_TITLE)
    .bind(DEFAULT_COMMUNITY_ONBOARDING_BODY)
    .bind(&recommended_channel_ids)
    .bind(&starter_tasks)
    .execute(db)
    .await?;

    Ok(())
}

/// POST /api/auth/login
async fn login(
    State(state): State<Arc<AppState>>,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(body): Json<LoginRequest>,
) -> Result<(HeaderMap, Json<AuthResponse>), AppError> {
    let identifier = body.identifier.trim().to_lowercase();
    let client_ip = extract_client_ip(
        &state,
        &headers,
        connect_info.as_ref().map(|Extension(info)| info),
    );

    if let Some(ip) = client_ip.as_deref() {
        enforce_rate_limit(
            &state.redis,
            format!("auth:login_ip:{ip}"),
            state
                .login_failure_ip_max_attempts
                .saturating_mul(LOGIN_REQUESTS_PER_IP_FACTOR),
            Duration::from_secs(state.login_failure_window_secs),
            "Too many login attempts. Please wait and try again.",
        )
        .await?;
    }

    // No account has an identifier this long (emails are capped at 255 characters), so reject it
    // before it reaches Redis or the database.
    if identifier.is_empty()
        || identifier.len() > MAX_EMAIL_LEN
        || body.password.len() > crate::services::auth::MAX_PASSWORD_BYTES
    {
        return Err(AppError::InvalidCredentials);
    }

    enforce_rate_limit(
        &state.redis,
        // Per address, so requests from elsewhere cannot use up the owner's attempts.
        format!(
            "auth:login:{}:{identifier}",
            client_ip.as_deref().unwrap_or("unknown")
        ),
        state.auth_rate_limit_max,
        Duration::from_secs(state.auth_rate_limit_window_secs),
        "Too many login attempts. Please wait and try again.",
    )
    .await?;

    // Find user by email or username (case-insensitive)
    let user = sqlx::query_as::<_, User>(
        "SELECT * FROM users WHERE lower(email) = lower($1) OR lower(username) = lower($1)",
    )
    .bind(&identifier)
    .fetch_optional(&state.db)
    .await?;

    let failure_key = match &user {
        Some(user) => login_failure_account_key(user.id),
        None => login_failure_user_key(&identifier),
    };
    ensure_login_not_temporarily_locked(&state, &failure_key, client_ip.as_deref()).await?;

    let Some(user) = user else {
        perform_dummy_password_verification(&body.password).await?;
        record_login_failure(&state, &failure_key, client_ip.as_deref()).await?;
        return Err(AppError::InvalidCredentials);
    };

    // OAuth-only accounts do not have a local password yet.
    if user.password_hash == "oauth" {
        perform_dummy_password_verification(&body.password).await?;
        record_login_failure(&state, &failure_key, client_ip.as_deref()).await?;
        return Err(AppError::InvalidCredentials);
    }

    // Verify password
    if !verify_password_async(&body.password, &user.password_hash).await? {
        record_login_failure(&state, &failure_key, client_ip.as_deref()).await?;
        return Err(AppError::InvalidCredentials);
    }

    clear_login_failures(&state, &failure_key, client_ip.as_deref()).await?;

    // Only after the password matched, so the reply does not reveal that the account exists.
    if user.disabled_at.is_some() {
        return Err(AppError::AccountDisabled);
    }

    let (token, user) = sign_in_or_ask_for_code(
        &state,
        &PendingSignIn::new(&user),
        Device::from_headers(&headers),
    )
    .await?;
    Ok(signed_in(&state, token, user))
}

/// POST /api/auth/logout — clears auth cookie (web) and revokes current token when provided.
/// No auth required; idempotent.
async fn logout(State(state): State<Arc<AppState>>, headers: HeaderMap) -> impl IntoResponse {
    if let Some(token) = token_from_request(&headers, &state.cookie_name) {
        let decoded =
            jsonwebtoken::DecodingKey::from_secret(state.jwt_secret.as_bytes()).and_then(|key| {
                jsonwebtoken::decode::<Claims>(
                    &token,
                    &key,
                    &jsonwebtoken::Validation::new(jsonwebtoken::Algorithm::HS256),
                )
            });
        if let Ok(data) = decoded {
            let revoked = crate::services::jwt_blacklist::blacklist_until_exp(
                &state.redis,
                &token,
                data.claims.exp,
            )
            .await
            .is_ok()
                && crate::services::image_proxy_grant::revoke_session(&state.redis, &data.claims)
                    .await
                    .is_ok();
            if !revoked {
                // Do not claim logout succeeded while the bearer token remains valid, but
                // still end the browser session so a reload cannot silently restore it.
                return (
                    StatusCode::SERVICE_UNAVAILABLE,
                    clear_auth_cookie_header(&state),
                    Json(serde_json::json!({ "error": "Could not revoke the session. Please try again." })),
                )
                    .into_response();
            }
            // The token is refused from here on; this takes the sign-in out of the list and ends
            // the notifications of its browser.
            if let Err(error) = sessions::end_one(
                &state.db,
                data.claims.sub,
                sessions::session_id(&data.claims),
            )
            .await
            {
                tracing::warn!("Taking a signed-out session off the list failed: {error}");
            }
            // Other tabs of this browser share the session that just ended.
            crate::ws::recheck_user_sessions(&state, data.claims.sub);
        }
    }

    let headers = clear_auth_cookie_header(&state);
    (StatusCode::OK, headers, Json(serde_json::json!({}))).into_response()
}

/// GET /api/auth/me — current user from token (for desktop secure-storage restore).
async fn get_me(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<UserPublic>, AppError> {
    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(claims.sub)
        .fetch_optional(&state.db)
        .await?
        .ok_or(AppError::NotFound("User not found".into()))?;
    Ok(Json(UserPublic::from(user)))
}

#[derive(Debug, serde::Serialize)]
struct LegalConsentStatus {
    /// Any of the three below: the app stays closed until they are accepted or read.
    required: bool,
    terms_required: bool,
    privacy_notice_required: bool,
    kvkk_notice_required: bool,
    current_terms_version: &'static str,
    current_privacy_notice_version: &'static str,
    current_kvkk_notice_version: &'static str,
    operator: &'static str,
    terms_url: Option<&'static str>,
    privacy_url: Option<&'static str>,
    kvkk_url: Option<&'static str>,
}

#[derive(sqlx::FromRow)]
struct SessionRow {
    #[sqlx(flatten)]
    user: User,
    #[sqlx(flatten)]
    outdated: OutdatedLegalDocuments,
}

#[derive(serde::Serialize)]
struct SessionResponse {
    user: UserPublic,
    /// Names this sign-in in the list of sign-ins; it opens nothing.
    session_id: Uuid,
    legal_consent: LegalConsentStatus,
    /// Absent until the account may use the app: see `require_auth_and_current_legal_consent`.
    #[serde(skip_serializing_if = "Option::is_none")]
    image_proxy: Option<crate::services::image_proxy_grant::ImageProxyGrant>,
}

/// Read user and legal status from one row snapshot; never mutate acknowledgement.
async fn get_session(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Response, AppError> {
    let row = sqlx::query_as::<_, SessionRow>(concat!(
        "SELECT u.*, ",
        outdated_legal_documents_sql!(),
        " FROM users u WHERE id = $1 AND token_version = $5 AND disabled_at IS NULL"
    ))
    .bind(claims.sub)
    .bind(current_terms_version())
    .bind(current_privacy_notice_version())
    .bind(current_kvkk_notice_version())
    .bind(claims.ver)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::Unauthorized)?;
    let may_use_app =
        !row.outdated.any() && (row.user.email_verified || !state.email_verification_required);
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(SessionResponse {
            image_proxy: may_use_app.then(|| {
                crate::services::image_proxy_grant::current_user_grant(&state.jwt_secret, &claims)
            }),
            session_id: sessions::session_id(&claims),
            user: UserPublic::from(row.user),
            legal_consent: LegalConsentStatus::new(row.outdated),
        }),
    )
        .into_response())
}

impl LegalConsentStatus {
    fn new(outdated: OutdatedLegalDocuments) -> Self {
        let documents = legal_documents();
        Self {
            required: outdated.any(),
            terms_required: outdated.terms_required,
            privacy_notice_required: outdated.privacy_notice_required,
            kvkk_notice_required: outdated.kvkk_notice_required,
            current_terms_version: current_terms_version(),
            current_privacy_notice_version: current_privacy_notice_version(),
            current_kvkk_notice_version: current_kvkk_notice_version(),
            operator: if documents.hosted {
                "hosted"
            } else {
                "self_hosted"
            },
            terms_url: documents.terms_url.as_deref(),
            privacy_url: documents.privacy_url.as_deref(),
            kvkk_url: documents.kvkk_url.as_deref(),
        }
    }
}

async fn public_legal_documents() -> Json<LegalConsentStatus> {
    Json(LegalConsentStatus::new(OutdatedLegalDocuments::default()))
}

#[derive(Debug, serde::Deserialize)]
struct LegalConsentRequest {
    terms_accepted: bool,
    terms_version: String,
    privacy_notice_acknowledged: bool,
    privacy_notice_version: String,
    kvkk_notice_acknowledged: bool,
    kvkk_notice_version: String,
}

/// GET /api/auth/legal-consent — current acknowledgement requirement for this session.
async fn get_legal_consent(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<LegalConsentStatus>, AppError> {
    let outdated = outdated_legal_documents(&state.db, claims.sub).await?;
    Ok(Json(LegalConsentStatus::new(outdated)))
}

/// POST /api/auth/legal-consent — atomically persist all current legal-document versions. The time
/// of a document that did not change stays: it says when that version was accepted.
async fn acknowledge_legal_consent(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<LegalConsentRequest>,
) -> Result<Json<LegalConsentStatus>, AppError> {
    validate_current_legal_documents(
        body.terms_accepted,
        body.terms_version.trim(),
        body.privacy_notice_acknowledged,
        body.privacy_notice_version.trim(),
        body.kvkk_notice_acknowledged,
        body.kvkk_notice_version.trim(),
    )?;

    let mut tx = state.db.begin().await?;
    let updated = sqlx::query_scalar::<_, Uuid>(
        r#"UPDATE users
           SET terms_version = $2,
               terms_accepted_at = CASE WHEN terms_version = $2
                   THEN COALESCE(terms_accepted_at, NOW()) ELSE NOW() END,
               privacy_notice_version = $3,
               privacy_notice_acknowledged_at = CASE WHEN privacy_notice_version = $3
                   THEN COALESCE(privacy_notice_acknowledged_at, NOW()) ELSE NOW() END,
               kvkk_notice_version = $4,
               kvkk_notice_acknowledged_at = CASE WHEN kvkk_notice_version = $4
                   THEN COALESCE(kvkk_notice_acknowledged_at, NOW()) ELSE NOW() END
           WHERE id = $1
             AND (
                 terms_version IS DISTINCT FROM $2
                 OR terms_accepted_at IS NULL
                 OR privacy_notice_version IS DISTINCT FROM $3
                 OR privacy_notice_acknowledged_at IS NULL
                 OR kvkk_notice_version IS DISTINCT FROM $4
                 OR kvkk_notice_acknowledged_at IS NULL
             )
           RETURNING id"#,
    )
    .bind(claims.sub)
    .bind(current_terms_version())
    .bind(current_privacy_notice_version())
    .bind(current_kvkk_notice_version())
    .fetch_optional(&mut *tx)
    .await?;

    if updated.is_some() {
        record_privacy_event(
            &mut tx,
            claims.sub,
            "legal_documents_acknowledged",
            Some(current_terms_version()),
            Some(current_privacy_notice_version()),
            Some(current_kvkk_notice_version()),
        )
        .await?;
    }
    tx.commit().await?;

    Ok(Json(LegalConsentStatus::new(
        OutdatedLegalDocuments::default(),
    )))
}
