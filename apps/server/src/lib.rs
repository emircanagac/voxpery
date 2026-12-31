//! Voxpery server library. Exposes app state and router for integration tests and binary.

use std::sync::Arc;
use std::time::Instant;

use axum::{
    body::{to_bytes, Body},
    extract::{DefaultBodyLimit, Request, State},
    http::{header, Method, StatusCode},
    middleware::{from_fn_with_state, map_response, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use dashmap::DashMap;
use serde_json::json;
use tokio::sync::broadcast;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

pub mod config;
pub mod errors;
pub mod middleware;
pub mod models;
pub mod routes;
pub mod services;
pub mod timestamp;
pub mod ws;

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct PendingVoiceMove {
    pub request_id: uuid::Uuid,
    pub actor_id: uuid::Uuid,
    pub target_user_id: uuid::Uuid,
    pub source_channel_id: uuid::Uuid,
    pub source_channel_name: String,
    pub destination_channel_id: uuid::Uuid,
    pub destination_channel_name: String,
    pub server_id: uuid::Uuid,
    pub reason: Option<String>,
}

/// Shared application state passed to all handlers.
pub struct AppState {
    pub started_at: Instant,
    pub instance_id: uuid::Uuid,
    pub db: sqlx::PgPool,
    pub redis: services::shared_redis::SharedRedis,
    pub jwt_secret: String,
    /// Encrypts the stored keys of two-step sign-in: `TWO_STEP_SECRET_KEY`, or the JWT secret.
    pub two_step_secret: String,
    pub jwt_expiration: i64,
    /// Broadcast channel for real-time events (messages, presence, etc.)
    pub tx: broadcast::Sender<ws::BroadcastEvent>,
    /// Connected WebSocket sessions: user_id -> list of sender handles
    pub sessions: DashMap<uuid::Uuid, Vec<ws::SessionQueue>>,
    /// Other backend instances of this deployment; see `ws::cluster`.
    pub peers: ws::cluster::Peers,
    /// Voice sessions: user_id -> channel_id
    pub voice_sessions: DashMap<uuid::Uuid, uuid::Uuid>,
    /// WebSocket connection that holds each user's voice session (connection id, sender). Only
    /// that connection may end it, so another tab or device of the same account cannot.
    pub voice_session_connections:
        DashMap<uuid::Uuid, (uuid::Uuid, tokio::sync::mpsc::Sender<ws::WsEvent>)>,
    /// Voice sessions whose connection dropped and that wait here for the client to come back:
    /// user_id -> (channel_id, id of the wait). A phone browser in the background often loses
    /// its WebSocket but keeps the call; while its LiveKit participant stays, the session is
    /// still this instance's and is reported to the others like a held one.
    pub voice_detached_sessions: DashMap<uuid::Uuid, (uuid::Uuid, uuid::Uuid)>,
    /// Active LiveKit participant SID per user, used to reject stale leave webhooks after rejoin.
    pub voice_participant_sids: DashMap<uuid::Uuid, String>,
    /// Moderator-requested voice moves keyed by target user and awaiting LiveKit verification.
    pub pending_voice_moves: DashMap<uuid::Uuid, PendingVoiceMove>,
    /// Voice channel active start times: channel_id -> epoch milliseconds while at least one participant is connected
    pub voice_channel_active_since_ms: DashMap<uuid::Uuid, u64>,
    /// Voice controls: user_id -> (self_muted, self_deafened, server_muted, server_deafened, screen_sharing, camera_on)
    pub voice_controls: DashMap<uuid::Uuid, (bool, bool, bool, bool, bool, bool)>,
    /// Active screen-share viewers keyed by (viewer_id, publisher_id).
    /// Entries are in-memory voice presence and are removed when either user leaves voice.
    pub screen_share_viewers: DashMap<(uuid::Uuid, uuid::Uuid), ()>,
    /// People who enlarged someone's camera, keyed and removed like `screen_share_viewers`.
    pub camera_viewers: DashMap<(uuid::Uuid, uuid::Uuid), ()>,
    pub auth_rate_limit_max: usize,
    pub auth_rate_limit_window_secs: u64,
    pub login_failure_max_attempts: usize,
    pub login_failure_ip_max_attempts: usize,
    pub login_failure_window_secs: u64,
    pub trusted_proxies: services::client_ip::TrustedProxySet,
    pub message_rate_limit_max: usize,
    pub message_rate_limit_window_secs: u64,
    pub observability_enabled: bool,
    pub observability_rate_limit_max: usize,
    pub observability_rate_limit_window_secs: u64,
    pub cookie_secure: bool,
    pub cookie_name: String,
    pub cors_origins: Vec<String>,
    pub turn_urls: Option<String>,
    pub turn_shared_secret: Option<String>,
    pub turn_credential_ttl_secs: u64,
    pub livekit_ws_url: Option<String>,
    pub livekit_api_url: Option<String>,
    pub livekit_api_key: Option<String>,
    pub livekit_api_secret: Option<String>,
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
    pub google_oauth_enabled: bool,
    pub frontend_url: Option<String>,
    pub public_api_url: Option<String>,
    pub turnstile_secret_key: Option<String>,
    pub turnstile_site_key: Option<String>,
    pub smtp_host: Option<String>,
    pub smtp_user: Option<String>,
    pub smtp_password: Option<String>,
    pub email_delivery_enabled: bool,
    pub email_verification_enabled: bool,
    pub email_verification_required: bool,
    pub password_reset_enabled: bool,
    /// Who may create an account; enforced in `services::registration`.
    pub registration_mode: services::registration::RegistrationMode,
    pub attachment_service: Arc<services::attachments::AttachmentService>,
    pub release_http_client: reqwest::Client,
    pub latest_release: routes::releases::LatestRelease,
    /// Set once the process was told to stop; see `services::shutdown`.
    pub shutdown: services::shutdown::Shutdown,
    /// VAPID identity for Web Push; `None` turns push notifications off.
    pub web_push: Option<Arc<services::web_push::WebPushConfig>>,
    /// Whether the server reads linked pages for the cards below messages.
    pub link_previews_enabled: bool,
}

impl AppState {
    /// Whether the user has a connection on any backend instance.
    pub fn is_online(&self, user_id: uuid::Uuid) -> bool {
        self.sessions.contains_key(&user_id) || self.peers.is_online(user_id)
    }
}

/// GET /health — liveness/readiness for load balancers and k8s.
async fn health_handler(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let db_ok = sqlx::query("SELECT 1").execute(&state.db).await.is_ok();
    let redis_ok = match state.redis.connection().await {
        Ok(mut conn) => redis::cmd("PING")
            .query_async(&mut conn)
            .await
            .map(|pong: String| pong.eq_ignore_ascii_case("pong"))
            .unwrap_or(false),
        Err(_) => false,
    };

    let overall_ok = db_ok && redis_ok;
    let status = if overall_ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };

    (
        status,
        Json(json!({
            "status": if overall_ok { "ok" } else { "unhealthy" }
        })),
    )
        .into_response()
}

pub fn should_sanitize_client_error(body: &str) -> bool {
    let text = body.to_ascii_lowercase();
    let patterns = [
        "uuid parsing failed",
        "number too large to fit",
        "failed to deserialize",
        "failed to parse",
        "invalid type",
        "expected `",
        "at line",
        "at column",
    ];
    patterns.iter().any(|pattern| text.contains(pattern))
}

async fn sanitize_verbose_client_errors(response: Response) -> Response {
    if response.status() != StatusCode::BAD_REQUEST
        && response.status() != StatusCode::UNPROCESSABLE_ENTITY
    {
        return response;
    }

    let (parts, body) = response.into_parts();
    let bytes = match to_bytes(body, 64 * 1024).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return Response::from_parts(parts, Body::from("Bad Request"));
        }
    };

    let body_text = String::from_utf8_lossy(&bytes);
    if should_sanitize_client_error(&body_text) {
        tracing::warn!("Sanitized verbose client error response");
        let mut sanitized = (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid request" })),
        )
            .into_response();
        if let Some(request_id) = parts.headers.get("x-request-id") {
            sanitized
                .headers_mut()
                .insert("x-request-id", request_id.clone());
        }
        return sanitized;
    }

    Response::from_parts(parts, Body::from(bytes))
}

fn is_local_origin(origin: &str) -> bool {
    origin.starts_with("http://localhost")
        || origin.starts_with("https://localhost")
        || origin.starts_with("http://127.0.0.1")
        || origin.starts_with("https://127.0.0.1")
        || origin.starts_with("http://tauri.localhost")
        || origin.starts_with("https://tauri.localhost")
        || origin.starts_with("tauri://localhost")
        || origin.starts_with("tauri://127.0.0.1")
        || origin.starts_with("voxpery://auth")
}

/// Whether a request comes from the window of the desktop app.
pub(crate) fn is_desktop_app_origin(origin: &str) -> bool {
    matches!(
        origin,
        "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost"
    )
}

fn is_dev_web_origin(origin: &str) -> bool {
    origin.starts_with("http://localhost")
        || origin.starts_with("https://localhost")
        || origin.starts_with("http://127.0.0.1")
        || origin.starts_with("https://127.0.0.1")
}

/// Validates CORS and cookie security configuration (used at startup).
pub fn validate_security_config(
    cors_origins: &[String],
    cookie_secure: bool,
    is_production: bool,
) -> Result<(), String> {
    if cors_origins.is_empty() {
        return Err("Invalid CORS configuration: CORS_ORIGINS cannot be empty".into());
    }
    if cors_origins.iter().any(|o| o == "*") {
        return Err(
            "Invalid CORS configuration: CORS_ORIGINS cannot contain '*' when credentials are enabled"
                .into(),
        );
    }
    if is_production && cors_origins.iter().any(|origin| is_dev_web_origin(origin)) {
        return Err(
            "Invalid CORS configuration: localhost/127.0.0.1 web origins are not allowed in production"
                .into(),
        );
    }
    let has_non_local_origin = cors_origins.iter().any(|o| !is_local_origin(o));
    if has_non_local_origin && !cookie_secure {
        return Err(
            "Invalid cookie security configuration: COOKIE_SECURE must be true for non-local origins"
                .into(),
        );
    }
    Ok(())
}

/// Shortest accepted signing secret (`openssl rand -hex 32` gives 64 characters).
const MIN_SIGNING_SECRET_LEN: usize = 32;

/// The `.env.example` placeholder marker; a value containing it was never changed.
const ENV_EXAMPLE_PLACEHOLDER: &str = "CHANGE_ME";

fn has_env_example_placeholder(value: &str) -> bool {
    value.to_ascii_uppercase().contains(ENV_EXAMPLE_PLACEHOLDER)
}

fn insecure_secret_reason(value: &str) -> Option<&'static str> {
    let value = value.trim();
    if value.is_empty() {
        Some("is empty")
    } else if has_env_example_placeholder(value) {
        Some("still has the .env.example placeholder")
    } else if value.len() < MIN_SIGNING_SECRET_LEN {
        Some("is shorter than 32 characters")
    } else {
        None
    }
}

/// Refuses secrets anyone could know or guess: with a known `JWT_SECRET` or LiveKit secret,
/// anyone can sign tokens for any account. `None` means the secret is not configured.
pub fn validate_secret_config(secrets: &[(&str, Option<&str>)]) -> Result<(), String> {
    let problems: Vec<String> = secrets
        .iter()
        .filter_map(|(name, value)| {
            let reason = insecure_secret_reason((*value)?)?;
            Some(format!("{name} {reason}"))
        })
        .collect();
    if problems.is_empty() {
        return Ok(());
    }
    Err(format!(
        "{}. Generate each with `openssl rand -hex 32` and set it in .env (see docs/DEPLOYMENT.md).",
        problems.join("; ")
    ))
}

/// True when the connection string still carries the `.env.example` database password.
pub fn database_url_has_placeholder(database_url: &str) -> bool {
    has_env_example_placeholder(database_url)
}

/// The Redis connection: `REDIS_URL`, with `REDIS_PASSWORD` added when the URL carries no
/// password of its own. Docker Compose gives the bundled Redis the same `REDIS_PASSWORD`, so an
/// existing `.env` keeps its `REDIS_URL=redis://redis:6379`.
pub fn redis_connection_info(
    redis_url: &str,
    redis_password: Option<&str>,
) -> redis::RedisResult<redis::ConnectionInfo> {
    let info = redis::IntoConnectionInfo::into_connection_info(redis_url)?;
    let settings = info.redis_settings().clone();
    match redis_password.filter(|password| !password.is_empty()) {
        Some(password) if settings.password().is_none() => {
            Ok(info.set_redis_settings(settings.set_password(password)))
        }
        _ => Ok(info),
    }
}

/// Why the server's Redis connection is weak, if it is: no password, or the `.env.example` one.
pub fn redis_password_warning(info: &redis::ConnectionInfo) -> Option<&'static str> {
    match info.redis_settings().password() {
        None => Some("Redis has no password; set REDIS_PASSWORD in .env (see docs/DEPLOYMENT.md)"),
        Some(password) if has_env_example_placeholder(password) => Some(
            "REDIS_PASSWORD is still the .env.example value; change it (see docs/DEPLOYMENT.md)",
        ),
        Some(_) => None,
    }
}

/// True when a seed admin password must not be used: the placeholder, or under 12 characters.
pub fn is_weak_seed_admin_password(password: &str) -> bool {
    password.chars().count() < 12 || has_env_example_placeholder(password)
}

async fn observe_backend_server_errors(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Response {
    let response = next.run(request).await;
    if services::observability::should_observe_backend_response(
        state.observability_enabled,
        response.status(),
    ) {
        services::observability::log_backend_5xx(response.status());
    }
    response
}

/// Validates optional integrations that can be disabled for self-hosted deployments.
pub fn validate_optional_integration_config(config: &config::Config) -> Result<(), String> {
    if config.google_client_id.is_some() != config.google_client_secret.is_some() {
        return Err(
            "Invalid Google OAuth configuration: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together"
                .into(),
        );
    }

    let smtp_values = [
        config.smtp_host.as_ref(),
        config.smtp_user.as_ref(),
        config.smtp_password.as_ref(),
    ];
    let configured_smtp_values = smtp_values.iter().filter(|value| value.is_some()).count();
    if configured_smtp_values > 0 && configured_smtp_values < smtp_values.len() {
        return Err(
            "Invalid SMTP configuration: SMTP_HOST, SMTP_USER, and SMTP_PASSWORD must be set together"
                .into(),
        );
    }

    if config.email_verification_required && !config.email_verification_enabled() {
        return Err(
            "Invalid email verification configuration: EMAIL_VERIFICATION_REQUIRED requires SMTP email delivery"
                .into(),
        );
    }

    Ok(())
}

/// Run database migrations. Used by the binary and by integration tests.
pub async fn run_migrations(pool: &sqlx::PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!("./migrations").run(pool).await
}

/// Build the application router. Used by the binary and by integration tests.
/// `cors_origins`: allowed CORS origins (e.g. from config or test defaults).
pub fn build_app(state: Arc<AppState>, cors_origins: Vec<String>) -> Router {
    let origins: Vec<header::HeaderValue> = cors_origins
        .iter()
        .filter_map(|o| o.trim().parse::<header::HeaderValue>().ok())
        .collect();
    let allow_origin = AllowOrigin::list(origins);
    let cors = CorsLayer::new()
        .allow_origin(allow_origin)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
        .allow_credentials(true);

    const BODY_LIMIT: usize = 10 * 1024 * 1024;
    let mut cookie_write_origins = cors_origins.clone();
    // The pending Google registration form is served by the API itself.
    if let Some(origin) = state
        .public_api_url
        .as_deref()
        .and_then(|value| reqwest::Url::parse(value).ok())
    {
        cookie_write_origins.push(origin.origin().ascii_serialization());
    }
    let cookie_csrf =
        middleware::csrf::CookieCsrfConfig::new(state.cookie_name.clone(), cookie_write_origins);

    let app = Router::new()
        .route("/health", get(health_handler))
        .nest("/api/system", routes::system::router(state.clone()))
        .nest("/api/auth", routes::auth::router(state.clone()))
        .nest("/api/friends", routes::friends::router(state.clone()))
        .nest("/api/blocks", routes::blocks::router(state.clone()))
        .nest(
            "/api/users",
            routes::user_notes::router(state.clone())
                .merge(routes::user_mutuals::router(state.clone())),
        )
        .nest("/api/dm", routes::dm::router(state.clone()))
        .nest("/api/images", routes::images::router(state.clone()))
        .nest("/api/servers", routes::servers::router(state.clone()))
        .nest("/api/channels", routes::channels::router(state.clone()))
        .nest(
            "/api/attachments",
            routes::attachments::router(state.clone()),
        )
        .nest("/api/messages", routes::messages::router(state.clone()))
        .nest(
            "/api/notifications",
            routes::notifications::router(state.clone()),
        )
        .nest("/api/push", routes::push::router(state.clone()))
        .nest("/api/releases", routes::releases::router(state.clone()))
        .nest("/api/webrtc", routes::webrtc::router(state.clone()))
        .route("/ws", axum::routing::get(ws::handler::ws_handler))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .layer(axum::middleware::from_fn(
            middleware::nul_text::refuse_nul_text,
        ))
        .layer(map_response(sanitize_verbose_client_errors))
        .layer(from_fn_with_state(
            cookie_csrf,
            middleware::csrf::protect_cookie_authenticated_writes,
        ))
        .layer(from_fn_with_state(
            state.clone(),
            observe_backend_server_errors,
        ))
        .layer(axum::middleware::from_fn(
            services::metrics::record_http_request,
        ))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .layer(map_response(middleware::security_headers::apply));

    app.with_state(state)
}

#[cfg(test)]
mod tests {
    use super::{
        config::Config, database_url_has_placeholder, is_weak_seed_admin_password,
        redis_connection_info, redis_password_warning, should_sanitize_client_error,
        validate_optional_integration_config, validate_secret_config, validate_security_config,
    };

    #[test]
    fn adds_the_redis_password_only_when_the_url_has_none() {
        let info = redis_connection_info("redis://redis:6379", Some("k8Hq2pX9")).unwrap();
        assert_eq!(info.redis_settings().password(), Some("k8Hq2pX9"));
        assert!(redis_password_warning(&info).is_none());

        let own = redis_connection_info("redis://:fromurl@redis:6379/1", Some("k8Hq2pX9")).unwrap();
        assert_eq!(own.redis_settings().password(), Some("fromurl"));
        assert_eq!(own.redis_settings().db(), 1);

        for password in [None, Some("")] {
            let open = redis_connection_info("redis://redis:6379", password).unwrap();
            assert!(open.redis_settings().password().is_none());
            assert!(redis_password_warning(&open)
                .unwrap()
                .contains("no password"));
        }

        let placeholder = redis_connection_info(
            "redis://redis:6379",
            Some("CHANGE_ME_TO_A_STRONG_REDIS_PASSWORD"),
        )
        .unwrap();
        let warning = redis_password_warning(&placeholder).unwrap();
        assert!(warning.contains(".env.example") && !warning.contains("CHANGE_ME"));
    }

    #[test]
    fn refuses_placeholder_empty_and_short_secrets() {
        let strong = "0123456789abcdef0123456789abcdef";
        assert!(validate_secret_config(&[
            ("JWT_SECRET", Some(strong)),
            ("TURN_SHARED_SECRET", None)
        ])
        .is_ok());
        for (value, reason) in [
            ("CHANGE_ME_TO_A_STRONG_RANDOM_SECRET", "placeholder"),
            ("change_me_but_lowercase_and_long_enough", "placeholder"),
            ("   ", "is empty"),
            ("short-secret", "shorter than 32"),
        ] {
            let error = validate_secret_config(&[("JWT_SECRET", Some(value))]).unwrap_err();
            assert!(
                error.contains("JWT_SECRET") && error.contains(reason),
                "{value}: {error}"
            );
            assert!(
                !error.contains(value.trim()) || value.trim().is_empty(),
                "never echo the secret"
            );
        }
        let error = validate_secret_config(&[
            ("JWT_SECRET", Some("short")),
            (
                "LIVEKIT_API_SECRET",
                Some("CHANGE_ME_TO_A_STRONG_32_PLUS_CHAR_SECRET"),
            ),
        ])
        .unwrap_err();
        assert!(error.contains("JWT_SECRET") && error.contains("LIVEKIT_API_SECRET"));
    }

    #[test]
    fn flags_placeholder_database_and_admin_passwords() {
        assert!(database_url_has_placeholder(
            "postgres://voxpery:CHANGE_ME_TO_A_STRONG_DATABASE_PASSWORD@postgres:5432/voxpery"
        ));
        assert!(!database_url_has_placeholder(
            "postgres://voxpery:k8Hq2pX9@postgres:5432/voxpery"
        ));
        assert!(is_weak_seed_admin_password(
            "CHANGE_ME_TO_A_STRONG_ADMIN_PASSWORD"
        ));
        assert!(is_weak_seed_admin_password("short-pass"));
        assert!(!is_weak_seed_admin_password("a-long-admin-passphrase"));
    }

    #[test]
    fn rejects_wildcard_cors() {
        let origins = vec!["*".to_string()];
        let result = validate_security_config(&origins, true, false);
        assert!(result.is_err());
    }

    #[test]
    fn rejects_non_local_without_secure_cookie() {
        let origins = vec!["https://voxpery.com".to_string()];
        let result = validate_security_config(&origins, false, false);
        assert!(result.is_err());
    }

    #[test]
    fn allows_local_without_secure_cookie() {
        let origins = vec!["http://localhost:5173".to_string()];
        let result = validate_security_config(&origins, false, false);
        assert!(result.is_ok());
    }

    #[test]
    fn allows_tauri_local_without_secure_cookie() {
        let origins = vec!["tauri://localhost".to_string()];
        let result = validate_security_config(&origins, false, false);
        assert!(result.is_ok());
    }

    #[test]
    fn allows_non_local_with_secure_cookie() {
        let origins = vec!["https://voxpery.com".to_string()];
        let result = validate_security_config(&origins, true, false);
        assert!(result.is_ok());
    }

    #[test]
    fn rejects_dev_web_origins_in_production() {
        let origins = vec!["http://localhost:5173".to_string()];
        let result = validate_security_config(&origins, true, true);
        assert!(result.is_err());
    }

    #[test]
    fn allows_tauri_localhost_origin_in_production() {
        let origins = vec!["http://tauri.localhost".to_string()];
        let result = validate_security_config(&origins, true, true);
        assert!(result.is_ok());
    }

    #[test]
    fn detects_verbose_client_error_patterns() {
        assert!(should_sanitize_client_error(
            "UUID parsing failed: invalid length"
        ));
        assert!(should_sanitize_client_error(
            "number too large to fit in target type"
        ));
        assert!(should_sanitize_client_error(
            "failed to deserialize JSON body"
        ));
        assert!(!should_sanitize_client_error("Invalid credentials"));
    }

    fn base_config_for_optional_integration_tests() -> Config {
        Config {
            database_url: "postgres://test".into(),
            db_max_connections: 5,
            db_acquire_timeout_secs: 10,
            db_idle_timeout_secs: 600,
            db_max_lifetime_secs: 1800,
            redis_url: "redis://localhost:6379".into(),
            redis_password: None,
            jwt_secret: "test-secret".into(),
            two_step_secret_key: None,
            jwt_expiration: 3600,
            server_host: "127.0.0.1".into(),
            server_port: 3001,
            is_production: false,
            cors_origins: vec!["http://localhost:5173".into()],
            auth_rate_limit_max: 10,
            auth_rate_limit_window_secs: 60,
            login_failure_max_attempts: 8,
            login_failure_ip_max_attempts: 20,
            login_failure_window_secs: 900,
            trusted_proxies: crate::services::client_ip::TrustedProxySet::default(),
            message_rate_limit_max: 30,
            message_rate_limit_window_secs: 10,
            metrics_bind: None,
            observability_enabled: false,
            observability_rate_limit_max: 120,
            observability_rate_limit_window_secs: 60,
            admin_email: None,
            admin_username: None,
            admin_password: None,
            cookie_secure: false,
            cookie_name: "voxpery_token".into(),
            turn_urls: None,
            turn_shared_secret: None,
            turn_credential_ttl_secs: 3600,
            livekit_ws_url: None,
            livekit_api_url: None,
            livekit_api_key: None,
            livekit_api_secret: None,
            google_client_id: None,
            google_client_secret: None,
            frontend_url: None,
            public_api_url: None,
            turnstile_secret_key: None,
            turnstile_site_key: None,
            smtp_host: None,
            smtp_user: None,
            smtp_password: None,
            email_verification_required: false,
            link_previews_enabled: true,
            registration_mode: crate::services::registration::RegistrationMode::Open,
            attachments_public_base_url: None,
            attachments_local_dir: "./storage/attachments".into(),
            attachments_s3_endpoint: None,
            attachments_s3_bucket: None,
            attachments_s3_region: "auto".into(),
            attachments_s3_access_key: None,
            attachments_s3_secret_key: None,
            attachments_s3_virtual_host: false,
            attachments_key_prefix: "attachments".into(),
            attachments_max_file_bytes: 10_485_760,
            attachments_max_files_per_request: 4,
            attachments_user_quota_bytes: crate::config::DEFAULT_ATTACHMENTS_USER_QUOTA_BYTES,
            attachments_total_quota_bytes: None,
            attachments_allowed_mime_prefixes: vec!["image/".into()],
            attachments_url_ttl_secs: 900,
            attachments_clamav_enabled: false,
            attachments_clamav_host: "clamav".into(),
            attachments_clamav_port: 3310,
            attachments_clamav_timeout_ms: 5000,
            attachments_clamav_fail_closed: true,
        }
    }

    #[test]
    fn rejects_partial_google_oauth_config() {
        let mut config = base_config_for_optional_integration_tests();
        config.google_client_id = Some("client".into());

        let result = validate_optional_integration_config(&config);

        assert!(result.is_err());
    }

    #[test]
    fn rejects_partial_smtp_config() {
        let mut config = base_config_for_optional_integration_tests();
        config.smtp_host = Some("smtp.example.com".into());

        let result = validate_optional_integration_config(&config);

        assert!(result.is_err());
    }

    #[test]
    fn rejects_required_email_verification_without_smtp() {
        let mut config = base_config_for_optional_integration_tests();
        config.email_verification_required = true;

        let result = validate_optional_integration_config(&config);

        assert!(result.is_err());
    }
}
