use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    extract::{ConnectInfo, State},
    http::HeaderMap,
    routing::{get, post},
    Extension, Json, Router,
};
use serde::{Deserialize, Serialize};

use crate::{
    services::{
        client_ip::resolve_client_ip,
        observability::{
            log_client_event, rate_limit_fingerprint, ClientObservabilityEvent, ObservabilityClient,
        },
        rate_limit::enforce_rate_limit,
    },
    AppState,
};

#[derive(Debug, Serialize)]
pub struct SystemFeaturesResponse {
    pub google_oauth_enabled: bool,
    pub email_delivery_enabled: bool,
    pub email_verification_enabled: bool,
    pub email_verification_required: bool,
    pub password_reset_enabled: bool,
    /// `open`, `invite` or `closed`: whether and how new accounts can be created.
    pub registration_mode: &'static str,
    pub observability_enabled: bool,
    /// True when this server hands out its own TURN credentials for voice.
    pub turn_enabled: bool,
    /// Public LiveKit address (`LIVEKIT_WS_URL`); desktop clients allow it for custom servers.
    pub voice_url: Option<String>,
    /// VAPID public key browsers subscribe with; absent when push notifications are off.
    pub web_push_public_key: Option<String>,
    /// Whether links in messages get cards with the title and picture of the page.
    pub link_previews_enabled: bool,
}

pub fn router(_state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route("/features", get(get_features))
        .route("/observability/events", post(record_observability_event))
}

async fn get_features(State(state): State<Arc<AppState>>) -> Json<SystemFeaturesResponse> {
    Json(SystemFeaturesResponse {
        google_oauth_enabled: state.google_oauth_enabled,
        email_delivery_enabled: state.email_delivery_enabled,
        email_verification_enabled: state.email_verification_enabled,
        email_verification_required: state.email_verification_required,
        password_reset_enabled: state.password_reset_enabled,
        registration_mode: state.registration_mode.as_str(),
        observability_enabled: state.observability_enabled,
        turn_enabled: state
            .turn_urls
            .as_deref()
            .is_some_and(|urls| urls.split(',').any(|url| !url.trim().is_empty())),
        voice_url: state.livekit_ws_url.clone(),
        web_push_public_key: state
            .web_push
            .as_ref()
            .map(|config| config.public_key().to_string()),
        link_previews_enabled: state.link_previews_enabled,
    })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ObservabilityEventRequest {
    event: ClientObservabilityEvent,
    client: ObservabilityClient,
}

async fn record_observability_event(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    connect_info: Option<Extension<ConnectInfo<SocketAddr>>>,
    Json(body): Json<ObservabilityEventRequest>,
) -> axum::http::StatusCode {
    if !state.observability_enabled {
        return axum::http::StatusCode::NO_CONTENT;
    }

    let peer_ip = connect_info
        .as_ref()
        .map(|Extension(ConnectInfo(addr))| addr.ip());
    let client_ip = resolve_client_ip(&headers, peer_ip, &state.trusted_proxies)
        .unwrap_or_else(|| "unknown".into());
    let fingerprint = rate_limit_fingerprint(&state.jwt_secret, &client_ip);
    let rate_result = enforce_rate_limit(
        &state.redis,
        format!("observability:{fingerprint}"),
        state.observability_rate_limit_max,
        Duration::from_secs(state.observability_rate_limit_window_secs),
        "Too many observability events",
    )
    .await;

    if rate_result.is_ok() {
        log_client_event(body.event, body.client);
    }

    // Observability must never alter product behavior or reveal rate-limit state.
    axum::http::StatusCode::NO_CONTENT
}
