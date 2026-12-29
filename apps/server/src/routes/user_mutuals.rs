use axum::{
    extract::{Path, State},
    middleware,
    routing::get,
    Extension, Json, Router,
};
use std::sync::Arc;
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{require_auth_and_current_legal_consent, Claims},
    routes::auth::DEFAULT_SERVER_INVITE_CODE,
    services::blocks,
    AppState,
};

/// Only ids: the caller knows their own servers and friends already.
#[derive(Debug, serde::Serialize, Default)]
struct MutualsResponse {
    server_ids: Vec<Uuid>,
    friend_ids: Vec<Uuid>,
}

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route("/{user_id}/mutuals", get(get_mutuals))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ))
}

/// GET /api/users/:user_id/mutuals — the servers and friends the caller has in common with
/// someone. Common friends are left out for strangers, who are neither friends with the caller nor
/// in one of their servers, and while either of the two blocks the other.
async fn get_mutuals(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(user_id): Path<Uuid>,
) -> Result<Json<MutualsResponse>, AppError> {
    if user_id == claims.sub {
        return Ok(Json(MutualsResponse::default()));
    }
    let server_ids: Vec<Uuid> = sqlx::query_scalar(
        r#"SELECT mine.server_id
           FROM server_members mine
           INNER JOIN server_members theirs
             ON theirs.server_id = mine.server_id AND theirs.user_id = $2
           INNER JOIN servers s ON s.id = mine.server_id
           WHERE mine.user_id = $1 AND s.invite_code <> $3
           ORDER BY mine.joined_at"#,
    )
    .bind(claims.sub)
    .bind(user_id)
    .bind(DEFAULT_SERVER_INVITE_CODE)
    .fetch_all(&state.db)
    .await?;

    let mut friend_ids: Vec<Uuid> = sqlx::query_scalar(
        r#"WITH mine AS (
               SELECT CASE WHEN user_a = $1 THEN user_b ELSE user_a END AS id
               FROM friendships WHERE user_a = $1 OR user_b = $1
           ), theirs AS (
               SELECT CASE WHEN user_a = $2 THEN user_b ELSE user_a END AS id
               FROM friendships WHERE user_a = $2 OR user_b = $2
           )
           SELECT u.id
           FROM mine
           INNER JOIN theirs ON theirs.id = mine.id
           INNER JOIN users u ON u.id = mine.id
           WHERE $3 OR EXISTS (SELECT 1 FROM mine WHERE id = $2)
           ORDER BY u.username"#,
    )
    .bind(claims.sub)
    .bind(user_id)
    .bind(!server_ids.is_empty())
    .fetch_all(&state.db)
    .await?;
    if !friend_ids.is_empty()
        && blocks::between(&state.db, claims.sub, user_id)
            .await?
            .is_some()
    {
        friend_ids.clear();
    }

    Ok(Json(MutualsResponse {
        server_ids,
        friend_ids,
    }))
}
