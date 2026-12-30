//! One budget per user for the requests that change a server.
use std::sync::Arc;

use axum::{
    extract::{Request, State},
    http::Method,
    middleware::Next,
    response::Response,
};

use super::auth::Claims;
use crate::{
    errors::AppError, services::rate_limit::enforce_community_change_rate_limit, AppState,
};

/// Limits every request that is not a read, so a new route of the router is covered without
/// having to remember it. Must run after the authentication layer, which sets the claims.
pub async fn limit_community_changes(
    State(state): State<Arc<AppState>>,
    req: Request,
    next: Next,
) -> Result<Response, AppError> {
    if !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS) {
        let claims = req
            .extensions()
            .get::<Claims>()
            .ok_or(AppError::Unauthorized)?;
        enforce_community_change_rate_limit(&state.redis, claims.sub).await?;
    }
    Ok(next.run(req).await)
}
