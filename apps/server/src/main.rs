//! Voxpery server binary. Uses the library for app setup and serving.

use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use tokio::sync::broadcast;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use voxpery_server::{
    build_app, config, database_url_has_placeholder, routes, services::shutdown,
    validate_optional_integration_config, validate_secret_config, validate_security_config, ws,
    AppState,
};

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();

    tracing_subscriber::registry()
        .with(tracing_subscriber::EnvFilter::new(
            std::env::var("RUST_LOG")
                .unwrap_or_else(|_| "voxpery_server=info,tower_http=info".into()),
        ))
        .with(tracing_subscriber::fmt::layer())
        .init();

    let config = config::Config::from_env();

    if config.is_production && config.trusted_proxies.is_empty() {
        tracing::warn!("TRUSTED_PROXY_CIDRS is empty; forwarded client-IP headers are disabled");
    }

    if let Err(msg) = validate_security_config(
        &config.cors_origins,
        config.cookie_secure,
        config.is_production,
    ) {
        tracing::error!("Invalid security configuration: {}", msg);
        return;
    }
    if let Err(msg) = validate_optional_integration_config(&config) {
        tracing::error!("Invalid optional integration configuration: {}", msg);
        return;
    }
    let web_push = match voxpery_server::services::web_push::WebPushConfig::from_env() {
        Ok(web_push) => web_push.map(Arc::new),
        Err(msg) => {
            tracing::error!("{}", msg);
            return;
        }
    };
    if let Err(msg) = validate_secret_config(&[
        ("JWT_SECRET", Some(config.jwt_secret.as_str())),
        ("TWO_STEP_SECRET_KEY", config.two_step_secret_key.as_deref()),
        ("LIVEKIT_API_SECRET", config.livekit_api_secret.as_deref()),
        ("TURN_SHARED_SECRET", config.turn_shared_secret.as_deref()),
    ]) {
        tracing::error!("Refusing to start with insecure secrets: {}", msg);
        return;
    }
    if database_url_has_placeholder(&config.database_url) {
        // Postgres is only reachable on the Compose network and loopback, and changing the
        // password of an existing volume needs a manual step, so this warns instead.
        tracing::warn!(
            "DATABASE_URL still uses a .env.example database password; change it (see docs/DEPLOYMENT.md)"
        );
    }

    let db = PgPoolOptions::new()
        .max_connections(config.db_max_connections)
        .acquire_timeout(Duration::from_secs(config.db_acquire_timeout_secs))
        .idle_timeout(Some(Duration::from_secs(config.db_idle_timeout_secs)))
        .max_lifetime(Some(Duration::from_secs(config.db_max_lifetime_secs)))
        .connect(&config.database_url)
        .await
        .expect("Failed to connect to database");

    let redis_info =
        voxpery_server::redis_connection_info(&config.redis_url, config.redis_password.as_deref())
            .expect("Invalid REDIS_URL");
    if config.is_production {
        if let Some(warning) = voxpery_server::redis_password_warning(&redis_info) {
            tracing::warn!("{warning}");
        }
    }
    let redis = redis::Client::open(redis_info).expect("Failed to initialize Redis client");
    let redis = voxpery_server::services::shared_redis::SharedRedis::new(redis);
    {
        let mut conn = redis
            .connection()
            .await
            .expect("Failed to connect to Redis");
        let _: String = redis::cmd("PING")
            .query_async(&mut conn)
            .await
            .expect("Failed to ping Redis");
    }

    sqlx::migrate!("./migrations")
        .run(&db)
        .await
        .expect("Failed to run migrations");

    tracing::info!("Database connected and migrations applied");

    let (tx, _rx) = broadcast::channel::<ws::BroadcastEvent>(4096);
    let instance_id = uuid::Uuid::new_v4();
    let attachment_service =
        match voxpery_server::services::attachments::AttachmentService::from_config(&config).await {
            Ok(service) => Arc::new(service),
            Err(e) => {
                tracing::error!("Attachment service initialization failed: {}", e);
                return;
            }
        };
    let release_http_client = reqwest::Client::builder()
        .user_agent("voxpery-server/releases")
        .timeout(Duration::from_secs(10))
        .build()
        .expect("Failed to build release metadata HTTP client");

    let state = Arc::new(AppState {
        instance_id,
        db,
        redis,
        jwt_secret: config.jwt_secret.clone(),
        two_step_secret: config
            .two_step_secret_key
            .clone()
            .unwrap_or_else(|| config.jwt_secret.clone()),
        jwt_expiration: config.jwt_expiration,
        tx,
        sessions: dashmap::DashMap::new(),
        peers: Default::default(),
        voice_sessions: dashmap::DashMap::new(),
        voice_session_connections: dashmap::DashMap::new(),
        voice_detached_sessions: dashmap::DashMap::new(),
        started_at: std::time::Instant::now(),
        voice_participant_sids: dashmap::DashMap::new(),
        pending_voice_moves: dashmap::DashMap::new(),
        voice_channel_active_since_ms: dashmap::DashMap::new(),
        voice_controls: dashmap::DashMap::new(),
        screen_share_viewers: dashmap::DashMap::new(),
        camera_viewers: dashmap::DashMap::new(),
        auth_rate_limit_max: config.auth_rate_limit_max,
        auth_rate_limit_window_secs: config.auth_rate_limit_window_secs,
        login_failure_max_attempts: config.login_failure_max_attempts,
        login_failure_ip_max_attempts: config.login_failure_ip_max_attempts,
        login_failure_window_secs: config.login_failure_window_secs,
        trusted_proxies: config.trusted_proxies.clone(),
        message_rate_limit_max: config.message_rate_limit_max,
        message_rate_limit_window_secs: config.message_rate_limit_window_secs,
        observability_enabled: config.observability_enabled,
        observability_rate_limit_max: config.observability_rate_limit_max,
        observability_rate_limit_window_secs: config.observability_rate_limit_window_secs,
        cookie_secure: config.cookie_secure,
        cookie_name: config.cookie_name.clone(),
        cors_origins: config.cors_origins.clone(),
        turn_urls: config.turn_urls.clone(),
        turn_shared_secret: config.turn_shared_secret.clone(),
        turn_credential_ttl_secs: config.turn_credential_ttl_secs,
        livekit_ws_url: config.livekit_ws_url.clone(),
        livekit_api_url: config.livekit_api_url.clone(),
        livekit_api_key: config.livekit_api_key.clone(),
        livekit_api_secret: config.livekit_api_secret.clone(),
        google_client_id: config.google_client_id.clone(),
        google_client_secret: config.google_client_secret.clone(),
        google_oauth_enabled: config.google_oauth_enabled(),
        frontend_url: config.frontend_url.clone(),
        public_api_url: config.public_api_url.clone(),
        turnstile_secret_key: config.turnstile_secret_key.clone(),
        turnstile_site_key: config.turnstile_site_key.clone(),
        smtp_host: config.smtp_host.clone(),
        smtp_user: config.smtp_user.clone(),
        smtp_password: config.smtp_password.clone(),
        email_delivery_enabled: config.email_delivery_enabled(),
        email_verification_enabled: config.email_verification_enabled(),
        email_verification_required: config.email_verification_required,
        link_previews_enabled: config.link_previews_enabled,
        password_reset_enabled: config.password_reset_enabled(),
        registration_mode: config.registration_mode,
        attachment_service,
        release_http_client,
        latest_release: Default::default(),
        shutdown: Default::default(),
        web_push,
    });
    ws::bus::spawn_redis_event_bridge(state.clone());
    ws::cluster::spawn_peer_sync(state.clone());
    voxpery_server::services::voice_revoke::spawn_startup_voice_reconciliation(state.clone());
    let registration_db = state.db.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        loop {
            interval.tick().await;
            if let Err(error) =
                voxpery_server::services::privacy::cleanup_expired_google_registrations(
                    &registration_db,
                )
                .await
            {
                tracing::warn!("Expired Google registration cleanup failed: {error}");
            }
            if let Err(error) =
                voxpery_server::services::privacy::cleanup_expired_desktop_registrations(
                    &registration_db,
                )
                .await
            {
                tracing::warn!("Expired desktop registration cleanup failed: {error}");
            }
        }
    });
    let release_state = state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(10 * 60));
        loop {
            interval.tick().await;
            if let Err(error) = voxpery_server::services::privacy::cleanup_expired_status_messages(
                &release_state.db,
            )
            .await
            {
                tracing::warn!("Expired status message cleanup failed: {error}");
            }
            if let Err(error) = voxpery_server::services::attachment_release::release_due_uploads(
                &release_state.db,
                &release_state.attachment_service,
            )
            .await
            {
                tracing::warn!("Releasing unused uploads failed: {error}");
            }
            if let Err(error) =
                voxpery_server::services::attachment_release::retry_pending_file_deletions(
                    &release_state.db,
                    &release_state.attachment_service,
                )
                .await
            {
                tracing::warn!("Retrying queued file removals failed: {error}");
            }
            if let Err(error) = voxpery_server::services::avatar_files::move_data_url_avatars(
                &release_state.db,
                &release_state.attachment_service,
            )
            .await
            {
                tracing::warn!("Moving stored avatars failed: {error}");
            }
            if let Err(error) =
                voxpery_server::services::link_previews::purge_expired_cache(&release_state.db)
                    .await
            {
                tracing::warn!("Link preview cache cleanup failed: {error}");
            }
            if let Err(error) =
                voxpery_server::services::server_invites::purge_expired(&release_state.db).await
            {
                tracing::warn!("Expired invite link cleanup failed: {error}");
            }
            if let Err(error) =
                voxpery_server::services::sessions::purge_ended(&release_state.db).await
            {
                tracing::warn!("Expired sign-in cleanup failed: {error}");
            }
            match voxpery_server::services::audit::purge_stale(&release_state.db).await {
                Ok((0, 0)) => {}
                Ok((cleared, deleted)) => tracing::info!(
                    "Audit log cleanup: {cleared} records lost their quoted text, {deleted} expired"
                ),
                Err(error) => tracing::warn!("Audit log cleanup failed: {error}"),
            }
        }
    });

    if let (Some(ref email), Some(ref username), Some(ref password)) = (
        &config.admin_email,
        &config.admin_username,
        &config.admin_password,
    ) {
        match routes::auth::ensure_seed_admin(&state.db, email, username, password).await {
            Ok(Some(admin_id)) => {
                if let Err(e) = routes::auth::ensure_default_server(&state.db, admin_id).await {
                    tracing::warn!(
                        "Failed to create default Voxpery server with admin owner: {}",
                        e
                    );
                }
            }
            Ok(None) => {}
            Err(e) => tracing::warn!("Seed admin skipped or failed: {}", e),
        }
    }

    if let Some(bind) = config.metrics_bind.clone() {
        let metrics_state = state.clone();
        tokio::spawn(async move {
            match tokio::net::TcpListener::bind(&bind).await {
                Ok(listener) => {
                    tracing::info!("Metrics listening on {}", bind);
                    let metrics = voxpery_server::services::metrics::router(metrics_state);
                    if let Err(e) = axum::serve(listener, metrics).await {
                        tracing::error!("Metrics listener terminated with error: {}", e);
                    }
                }
                Err(e) => tracing::error!("Failed to bind metrics listener on {}: {}", bind, e),
            }
        });
    }

    let app = build_app(state.clone(), config.cors_origins);

    let listener = match bind_listener(&config.server_host, config.server_port).await {
        Ok(listener) => listener,
        Err(e) => {
            tracing::error!(
                "Failed to bind server listener on {}:{}: {}",
                config.server_host,
                config.server_port,
                e
            );
            return;
        }
    };
    if let Ok(addr) = listener.local_addr() {
        tracing::info!("🚀 Voxpery server running on {}", addr);
    }

    // On a stop signal the listener closes, open WebSockets are told to reconnect (close code
    // 1012) and requests already running get a bounded time to finish.
    let signal_state = state.clone();
    let server = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        wait_for_stop_signal().await;
        tracing::info!("Stop signal received; shutting down gracefully");
        signal_state.shutdown.begin();
    });
    let drain_limit = async {
        state.shutdown.started().await;
        tokio::time::sleep(shutdown::HTTP_DRAIN_TIMEOUT).await;
    };
    tokio::select! {
        result = server => {
            if let Err(e) = result {
                tracing::error!("HTTP server terminated with error: {}", e);
            }
        }
        _ = drain_limit => {
            tracing::warn!("Requests were still running when the shutdown time ran out");
        }
    }
    // Each closing WebSocket reports its user offline to the other instances before the exit.
    let still_open = state
        .shutdown
        .wait_for_sockets(shutdown::SOCKET_DRAIN_TIMEOUT)
        .await;
    if still_open > 0 {
        tracing::warn!(
            "{} WebSocket connections did not finish closing",
            still_open
        );
    }
    tracing::info!("Shutdown complete");
}

/// Binds the API port. `0.0.0.0` means every address, IPv6 included; a host without IPv6 cannot
/// open that socket, so it listens on IPv4 alone.
async fn bind_listener(host: &str, port: u16) -> std::io::Result<tokio::net::TcpListener> {
    if host != "0.0.0.0" {
        return tokio::net::TcpListener::bind(format!("{host}:{port}")).await;
    }
    match tokio::net::TcpListener::bind((std::net::Ipv6Addr::UNSPECIFIED, port)).await {
        Err(e) if e.kind() != std::io::ErrorKind::AddrInUse => {
            tracing::warn!("IPv6 is not available ({}); listening on IPv4 only", e);
            tokio::net::TcpListener::bind((std::net::Ipv4Addr::UNSPECIFIED, port)).await
        }
        result => result,
    }
}

/// Resolves on Ctrl+C or, on Unix, SIGTERM (what `docker stop` sends).
async fn wait_for_stop_signal() {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
}
