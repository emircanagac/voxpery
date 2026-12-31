use crate::services::client_ip::TrustedProxySet;

/// Application configuration loaded from environment variables.
pub struct Config {
    pub database_url: String,
    pub db_max_connections: u32,
    pub db_acquire_timeout_secs: u64,
    pub db_idle_timeout_secs: u64,
    pub db_max_lifetime_secs: u64,
    pub redis_url: String,
    /// `REDIS_PASSWORD`: added to `redis_url` when the URL carries no password.
    pub redis_password: Option<String>,
    pub jwt_secret: String,
    /// Encrypts the stored keys of two-step sign-in (`TWO_STEP_SECRET_KEY`); unset uses
    /// `JWT_SECRET`.
    pub two_step_secret_key: Option<String>,
    pub jwt_expiration: i64,
    pub server_host: String,
    pub server_port: u16,
    pub is_production: bool,
    /// Allowed CORS origins. Use `CORS_ORIGINS` (comma-separated) or legacy `CORS_ORIGIN`. Include `null` for Tauri desktop app (release build often sends Origin: null).
    pub cors_origins: Vec<String>,
    pub auth_rate_limit_max: usize,
    pub auth_rate_limit_window_secs: u64,
    pub login_failure_max_attempts: usize,
    pub login_failure_ip_max_attempts: usize,
    pub login_failure_window_secs: u64,
    /// Reverse proxy source networks allowed to supply client IP headers.
    pub trusted_proxies: TrustedProxySet,
    pub message_rate_limit_max: usize,
    pub message_rate_limit_window_secs: u64,
    /// Emit allowlisted, privacy-safe operational events. Disabled by default.
    /// Address of the internal Prometheus listener; unset keeps it off.
    pub metrics_bind: Option<String>,
    pub observability_enabled: bool,
    pub observability_rate_limit_max: usize,
    pub observability_rate_limit_window_secs: u64,
    /// Optional admin account for default setup. If all three are set, a user is created at startup (if none with that email exists) and becomes owner of the default Voxpery server.
    pub admin_email: Option<String>,
    pub admin_username: Option<String>,
    pub admin_password: Option<String>,
    /// Auth cookie: Secure flag (set true in production over HTTPS).
    pub cookie_secure: bool,
    /// Auth cookie name (httpOnly session cookie for web).
    pub cookie_name: String,
    /// TURN server URLs (comma-separated). Served via API so credentials are not in frontend bundle.
    pub turn_urls: Option<String>,
    /// Shared secret for coturn REST API credentials (use_auth_secret).
    pub turn_shared_secret: Option<String>,
    /// TURN credential lifetime in seconds.
    pub turn_credential_ttl_secs: u64,
    /// Public LiveKit WebSocket URL returned to clients.
    pub livekit_ws_url: Option<String>,
    /// Optional server-to-server LiveKit HTTP API URL.
    pub livekit_api_url: Option<String>,
    pub livekit_api_key: Option<String>,
    pub livekit_api_secret: Option<String>,
    /// Google OAuth: client ID and secret. If both set, "Sign in with Google" is enabled.
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
    /// Public web app URL used for user-facing email links.
    pub frontend_url: Option<String>,
    /// Public base URL of this API (for OAuth redirect_uri). e.g. http://localhost:3001 or https://api.voxpery.com
    pub public_api_url: Option<String>,
    /// Cloudflare Turnstile Secret Key for CAPTCHA validation
    pub turnstile_secret_key: Option<String>,
    /// Cloudflare Turnstile public site key for browser-hosted registration forms.
    pub turnstile_site_key: Option<String>,
    /// SMTP Host for sending emails (e.g. smtp.gmail.com)
    pub smtp_host: Option<String>,
    /// SMTP User
    pub smtp_user: Option<String>,
    /// SMTP Password (App Password)
    pub smtp_password: Option<String>,
    /// Require verified email addresses for flows that enforce email trust.
    pub email_verification_required: bool,
    /// Cards for links in messages; the server then requests the linked pages.
    pub link_previews_enabled: bool,
    /// Who may create an account (`REGISTRATION_MODE`: open, invite or closed).
    pub registration_mode: crate::services::registration::RegistrationMode,
    /// Public base URL for attachment links (optional, falls back to PUBLIC_API_URL).
    pub attachments_public_base_url: Option<String>,
    /// Local attachment directory for uploaded files.
    pub attachments_local_dir: String,
    /// S3 compatible storage for new attachments; unset keeps them on the local disk.
    pub attachments_s3_endpoint: Option<String>,
    pub attachments_s3_bucket: Option<String>,
    pub attachments_s3_region: String,
    pub attachments_s3_access_key: Option<String>,
    pub attachments_s3_secret_key: Option<String>,
    pub attachments_s3_virtual_host: bool,
    /// Prefix used for stored attachment object keys.
    pub attachments_key_prefix: String,
    /// Per-file upload size limit for attachment uploads.
    pub attachments_max_file_bytes: usize,
    /// Max files accepted in a single upload request.
    pub attachments_max_files_per_request: usize,
    /// Upload storage each account may use (`ATTACHMENTS_USER_QUOTA_BYTES`, default 1 GiB).
    pub attachments_user_quota_bytes: i64,
    /// Upload storage all accounts may use together (`ATTACHMENTS_TOTAL_QUOTA_BYTES`); unset or
    /// empty means no shared limit.
    pub attachments_total_quota_bytes: Option<i64>,
    /// Allowed MIME type prefixes/exact values for uploaded files.
    pub attachments_allowed_mime_prefixes: Vec<String>,
    /// Signed attachment URL lifetime in seconds.
    pub attachments_url_ttl_secs: u64,
    /// Enable ClamAV scan during upload.
    pub attachments_clamav_enabled: bool,
    /// ClamAV host.
    pub attachments_clamav_host: String,
    /// ClamAV TCP port.
    pub attachments_clamav_port: u16,
    /// ClamAV request timeout in milliseconds. Long enough for a large archive and for a signature
    /// update, during which ClamAV does not answer.
    pub attachments_clamav_timeout_ms: u64,
    /// If true, upload fails when scanner is unavailable.
    pub attachments_clamav_fail_closed: bool,
}

impl Config {
    pub fn from_env() -> Self {
        let app_env = std::env::var("APP_ENV")
            .ok()
            .or_else(|| std::env::var("NODE_ENV").ok())
            .unwrap_or_else(|| "development".into());
        let is_production = app_env.eq_ignore_ascii_case("production");

        let cors_origins_from_env = std::env::var("CORS_ORIGINS")
            .ok()
            .map(|s| {
                s.split(',')
                    .map(|x| x.trim().to_string())
                    .filter(|x| !x.is_empty())
                    .collect::<Vec<_>>()
            })
            .filter(|v| !v.is_empty());
        if is_production && cors_origins_from_env.is_none() {
            panic!("CORS_ORIGINS must be explicitly set when APP_ENV/NODE_ENV is production");
        }
        let cors_origins = cors_origins_from_env.unwrap_or_else(|| {
            // DEV ONLY: For production, set CORS_ORIGINS explicitly.
            // Include "null" only if Tauri desktop app (release build) needs it.
            // Example: CORS_ORIGINS=https://voxpery.com,tauri://localhost,null
            vec![
                std::env::var("CORS_ORIGIN").unwrap_or_else(|_| "http://localhost:5173".into()),
                "http://127.0.0.1:5173".into(),
                "tauri://localhost".into(),
                "tauri://127.0.0.1".into(),
                "voxpery://auth".into(),
                // "null" removed from default - add explicitly via CORS_ORIGINS if needed for Tauri
            ]
        });
        let trusted_proxy_cidrs = std::env::var("TRUSTED_PROXY_CIDRS").ok();
        let trusted_proxies = TrustedProxySet::parse(trusted_proxy_cidrs.as_deref())
            .unwrap_or_else(|message| panic!("{message}"));

        Self {
            database_url: std::env::var("DATABASE_URL").expect("DATABASE_URL must be set"),
            db_max_connections: std::env::var("DB_MAX_CONNECTIONS")
                .unwrap_or_else(|_| "50".into())
                .parse()
                .expect("DB_MAX_CONNECTIONS must be a number"),
            db_acquire_timeout_secs: std::env::var("DB_ACQUIRE_TIMEOUT")
                .unwrap_or_else(|_| "10".into())
                .parse()
                .expect("DB_ACQUIRE_TIMEOUT must be a number (seconds)"),
            db_idle_timeout_secs: std::env::var("DB_IDLE_TIMEOUT")
                .unwrap_or_else(|_| "600".into())
                .parse()
                .expect("DB_IDLE_TIMEOUT must be a number (seconds)"),
            db_max_lifetime_secs: std::env::var("DB_MAX_LIFETIME")
                .unwrap_or_else(|_| "1800".into())
                .parse()
                .expect("DB_MAX_LIFETIME must be a number (seconds)"),
            redis_url: std::env::var("REDIS_URL")
                .unwrap_or_else(|_| "redis://localhost:6379".into()),
            redis_password: std::env::var("REDIS_PASSWORD")
                .ok()
                .filter(|password| !password.is_empty()),
            jwt_secret: std::env::var("JWT_SECRET").expect("JWT_SECRET must be set"),
            two_step_secret_key: std::env::var("TWO_STEP_SECRET_KEY")
                .ok()
                .filter(|key| !key.trim().is_empty()),
            jwt_expiration: std::env::var("JWT_EXPIRATION")
                .unwrap_or_else(|_| "2592000".into())
                .parse()
                .expect("JWT_EXPIRATION must be a number"),
            server_host: std::env::var("SERVER_HOST").unwrap_or_else(|_| "0.0.0.0".into()),
            server_port: std::env::var("SERVER_PORT")
                .unwrap_or_else(|_| "3001".into())
                .parse()
                .expect("SERVER_PORT must be a number"),
            is_production,
            cors_origins,
            auth_rate_limit_max: std::env::var("AUTH_RATE_LIMIT_MAX")
                .unwrap_or_else(|_| "10".into())
                .parse()
                .expect("AUTH_RATE_LIMIT_MAX must be a number"),
            auth_rate_limit_window_secs: std::env::var("AUTH_RATE_LIMIT_WINDOW_SECS")
                .unwrap_or_else(|_| "60".into())
                .parse()
                .expect("AUTH_RATE_LIMIT_WINDOW_SECS must be a number"),
            login_failure_max_attempts: std::env::var("LOGIN_FAILURE_MAX_ATTEMPTS")
                .unwrap_or_else(|_| "8".into())
                .parse()
                .expect("LOGIN_FAILURE_MAX_ATTEMPTS must be a number"),
            login_failure_ip_max_attempts: std::env::var("LOGIN_FAILURE_IP_MAX_ATTEMPTS")
                .unwrap_or_else(|_| "20".into())
                .parse()
                .expect("LOGIN_FAILURE_IP_MAX_ATTEMPTS must be a number"),
            login_failure_window_secs: std::env::var("LOGIN_FAILURE_WINDOW_SECS")
                .unwrap_or_else(|_| "900".into())
                .parse()
                .expect("LOGIN_FAILURE_WINDOW_SECS must be a number"),
            trusted_proxies,
            message_rate_limit_max: std::env::var("MESSAGE_RATE_LIMIT_MAX")
                .unwrap_or_else(|_| "30".into())
                .parse()
                .expect("MESSAGE_RATE_LIMIT_MAX must be a number"),
            message_rate_limit_window_secs: std::env::var("MESSAGE_RATE_LIMIT_WINDOW_SECS")
                .unwrap_or_else(|_| "10".into())
                .parse()
                .expect("MESSAGE_RATE_LIMIT_WINDOW_SECS must be a number"),
            metrics_bind: std::env::var("METRICS_BIND")
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty()),
            observability_enabled: std::env::var("OBSERVABILITY_ENABLED")
                .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
                .unwrap_or(false),
            observability_rate_limit_max: std::env::var("OBSERVABILITY_RATE_LIMIT_MAX")
                .unwrap_or_else(|_| "120".into())
                .parse()
                .expect("OBSERVABILITY_RATE_LIMIT_MAX must be a number"),
            observability_rate_limit_window_secs: std::env::var(
                "OBSERVABILITY_RATE_LIMIT_WINDOW_SECS",
            )
            .unwrap_or_else(|_| "60".into())
            .parse()
            .expect("OBSERVABILITY_RATE_LIMIT_WINDOW_SECS must be a number"),
            admin_email: std::env::var("ADMIN_EMAIL").ok().filter(|s| !s.is_empty()),
            admin_username: std::env::var("ADMIN_USERNAME")
                .ok()
                .filter(|s| !s.is_empty()),
            admin_password: std::env::var("ADMIN_PASSWORD")
                .ok()
                .filter(|s| !s.is_empty()),
            cookie_secure: std::env::var("COOKIE_SECURE")
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(false),
            cookie_name: std::env::var("AUTH_COOKIE_NAME")
                .unwrap_or_else(|_| "voxpery_token".into()),
            turn_urls: std::env::var("TURN_URLS").ok().filter(|s| !s.is_empty()),
            turn_shared_secret: std::env::var("TURN_SHARED_SECRET")
                .ok()
                .filter(|s| !s.is_empty()),
            turn_credential_ttl_secs: std::env::var("TURN_CREDENTIAL_TTL_SECS")
                .unwrap_or_else(|_| "3600".into())
                .parse()
                .expect("TURN_CREDENTIAL_TTL_SECS must be a number"),
            livekit_ws_url: std::env::var("LIVEKIT_WS_URL")
                .ok()
                .filter(|s| !s.is_empty()),
            livekit_api_url: std::env::var("LIVEKIT_API_URL")
                .ok()
                .filter(|s| !s.is_empty()),
            livekit_api_key: std::env::var("LIVEKIT_API_KEY")
                .ok()
                .filter(|s| !s.is_empty()),
            livekit_api_secret: std::env::var("LIVEKIT_API_SECRET")
                .ok()
                .filter(|s| !s.is_empty()),
            google_client_id: std::env::var("GOOGLE_CLIENT_ID")
                .ok()
                .filter(|s| !s.is_empty()),
            google_client_secret: std::env::var("GOOGLE_CLIENT_SECRET")
                .ok()
                .filter(|s| !s.is_empty()),
            frontend_url: std::env::var("FRONTEND_URL")
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|s| !s.is_empty()),
            public_api_url: std::env::var("PUBLIC_API_URL")
                .ok()
                .filter(|s| !s.is_empty()),
            turnstile_secret_key: std::env::var("TURNSTILE_SECRET_KEY")
                .ok()
                .filter(|s| !s.is_empty()),
            turnstile_site_key: std::env::var("TURNSTILE_SITE_KEY")
                .ok()
                .or_else(|| std::env::var("VITE_TURNSTILE_SITE_KEY").ok())
                .filter(|s| !s.is_empty()),
            smtp_host: std::env::var("SMTP_HOST").ok().filter(|s| !s.is_empty()),
            smtp_user: std::env::var("SMTP_USER").ok().filter(|s| !s.is_empty()),
            smtp_password: std::env::var("SMTP_PASSWORD")
                .ok()
                .filter(|s| !s.is_empty()),
            email_verification_required: std::env::var("EMAIL_VERIFICATION_REQUIRED")
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(false),
            link_previews_enabled: std::env::var("LINK_PREVIEWS_ENABLED")
                .map(|v| !(v.trim() == "0" || v.trim().eq_ignore_ascii_case("false")))
                .unwrap_or(true),
            registration_mode: crate::services::registration::RegistrationMode::parse(
                std::env::var("REGISTRATION_MODE").ok().as_deref(),
            )
            .unwrap_or_else(|message| panic!("{message}")),
            attachments_public_base_url: std::env::var("ATTACHMENTS_PUBLIC_BASE_URL")
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|s| !s.is_empty()),
            attachments_local_dir: std::env::var("ATTACHMENTS_LOCAL_DIR")
                .unwrap_or_else(|_| "./storage/attachments".into()),
            attachments_s3_endpoint: std::env::var("ATTACHMENTS_S3_ENDPOINT")
                .ok()
                .filter(|s| !s.trim().is_empty()),
            attachments_s3_bucket: std::env::var("ATTACHMENTS_S3_BUCKET")
                .ok()
                .filter(|s| !s.trim().is_empty()),
            attachments_s3_region: std::env::var("ATTACHMENTS_S3_REGION")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "auto".into()),
            attachments_s3_access_key: std::env::var("ATTACHMENTS_S3_ACCESS_KEY").ok(),
            attachments_s3_secret_key: std::env::var("ATTACHMENTS_S3_SECRET_KEY").ok(),
            attachments_s3_virtual_host: std::env::var("ATTACHMENTS_S3_VIRTUAL_HOST")
                .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
                .unwrap_or(false),
            attachments_key_prefix: std::env::var("ATTACHMENTS_KEY_PREFIX")
                .unwrap_or_else(|_| "attachments".into())
                .trim_matches('/')
                .to_string(),
            attachments_max_file_bytes: std::env::var("ATTACHMENTS_MAX_FILE_BYTES")
                .unwrap_or_else(|_| "52428800".into())
                .parse()
                .expect("ATTACHMENTS_MAX_FILE_BYTES must be a number"),
            attachments_max_files_per_request: std::env::var("ATTACHMENTS_MAX_FILES_PER_REQUEST")
                .unwrap_or_else(|_| "4".into())
                .parse()
                .expect("ATTACHMENTS_MAX_FILES_PER_REQUEST must be a number"),
            attachments_user_quota_bytes: parse_positive_bytes(
                "ATTACHMENTS_USER_QUOTA_BYTES",
                std::env::var("ATTACHMENTS_USER_QUOTA_BYTES").ok(),
            )
            .unwrap_or(DEFAULT_ATTACHMENTS_USER_QUOTA_BYTES),
            attachments_total_quota_bytes: parse_positive_bytes(
                "ATTACHMENTS_TOTAL_QUOTA_BYTES",
                std::env::var("ATTACHMENTS_TOTAL_QUOTA_BYTES").ok(),
            ),
            attachments_allowed_mime_prefixes: std::env::var(
                "ATTACHMENTS_ALLOWED_MIME_PREFIXES",
            )
            .unwrap_or_else(|_| {
                "image/,video/,audio/,application/pdf,text/plain,application/zip,application/x-zip-compressed,application/octet-stream".into()
            })
            .split(',')
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
            .collect(),
            attachments_url_ttl_secs: std::env::var("ATTACHMENTS_URL_TTL_SECS")
                .unwrap_or_else(|_| "900".into())
                .parse()
                .expect("ATTACHMENTS_URL_TTL_SECS must be a number"),
            attachments_clamav_enabled: std::env::var("ATTACHMENTS_CLAMAV_ENABLED")
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(false),
            attachments_clamav_host: std::env::var("ATTACHMENTS_CLAMAV_HOST")
                .unwrap_or_else(|_| "clamav".into()),
            attachments_clamav_port: std::env::var("ATTACHMENTS_CLAMAV_PORT")
                .unwrap_or_else(|_| "3310".into())
                .parse()
                .expect("ATTACHMENTS_CLAMAV_PORT must be a number"),
            attachments_clamav_timeout_ms: std::env::var("ATTACHMENTS_CLAMAV_TIMEOUT_MS")
                .unwrap_or_else(|_| "90000".into())
                .parse()
                .expect("ATTACHMENTS_CLAMAV_TIMEOUT_MS must be a number"),
            attachments_clamav_fail_closed: std::env::var("ATTACHMENTS_CLAMAV_FAIL_CLOSED")
                .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                .unwrap_or(true),
        }
    }

    pub fn google_oauth_enabled(&self) -> bool {
        self.google_client_id.is_some() && self.google_client_secret.is_some()
    }

    pub fn email_delivery_enabled(&self) -> bool {
        self.smtp_host.is_some() && self.smtp_user.is_some() && self.smtp_password.is_some()
    }

    pub fn email_verification_enabled(&self) -> bool {
        self.email_delivery_enabled()
    }

    pub fn password_reset_enabled(&self) -> bool {
        self.email_delivery_enabled()
    }
}

/// Upload storage each account may use unless `ATTACHMENTS_USER_QUOTA_BYTES` says otherwise.
pub const DEFAULT_ATTACHMENTS_USER_QUOTA_BYTES: i64 = 1_073_741_824;

/// A byte count from the environment: unset or empty is `None`; anything else must be a positive
/// whole number, or the server refuses to start.
fn parse_positive_bytes(name: &str, raw: Option<String>) -> Option<i64> {
    let raw = raw?;
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    match trimmed.parse::<i64>() {
        Ok(value) if value > 0 => Some(value),
        _ => panic!("{name} must be a positive number of bytes"),
    }
}

#[cfg(test)]
mod byte_setting_tests {
    use super::parse_positive_bytes;

    #[test]
    fn byte_settings_accept_positive_numbers_and_treat_empty_as_unset() {
        assert_eq!(parse_positive_bytes("X", None), None);
        assert_eq!(parse_positive_bytes("X", Some("  ".into())), None);
        assert_eq!(
            parse_positive_bytes("X", Some("524288000".into())),
            Some(524_288_000)
        );
    }

    #[test]
    #[should_panic(expected = "X must be a positive number of bytes")]
    fn byte_settings_refuse_zero() {
        parse_positive_bytes("X", Some("0".into()));
    }
}
