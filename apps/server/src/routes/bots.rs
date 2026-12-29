//! Routes a bot calls about itself. Managing bots lives in `servers_bots.rs`.
use axum::{extract::State, http::HeaderMap, routing::get, Json, Router};
use std::sync::Arc;
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::token_from_request,
    services::bots::{authenticate_bot, is_bot_token},
    AppState,
};

#[derive(Debug, serde::Serialize)]
struct BotIdentity {
    user_id: Uuid,
    username: String,
    server_id: Uuid,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/me", get(get_bot_identity))
}

/// GET /api/bots/me — the bot behind the token and the server it belongs to.
async fn get_bot_identity(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<Json<BotIdentity>, AppError> {
    let token = token_from_request(&headers, &state.cookie_name)
        .filter(|token| is_bot_token(token))
        .ok_or(AppError::Unauthorized)?;
    let bot = authenticate_bot(&state.db, &token)
        .await?
        .ok_or(AppError::Unauthorized)?;
    Ok(Json(BotIdentity {
        user_id: bot.id,
        username: bot.username,
        server_id: bot.server_id,
    }))
}
