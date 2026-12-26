use axum::{
    extract::{Path, State},
    middleware,
    routing::{get, put},
    Extension, Json, Router,
};
use std::{sync::Arc, time::Duration};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{require_auth_and_current_legal_consent, Claims},
    services::{blocks, rate_limit::enforce_rate_limit},
    timestamp::Timestamp,
    AppState,
};

const MAX_BLOCKS: i64 = 1000;
const BLOCK_CHANGES_PER_MINUTE: usize = 30;

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
struct BlockedUser {
    id: Uuid,
    username: String,
    avatar_url: Option<String>,
    blocked_at: Timestamp,
}

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route("/", get(list_blocks))
        .route("/{user_id}", put(block_user).delete(unblock_user))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ))
}

/// GET /api/blocks — the people the caller blocked, newest first. Who blocked the caller is
/// never returned anywhere.
async fn list_blocks(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<Vec<BlockedUser>>, AppError> {
    let blocked = sqlx::query_as::<_, BlockedUser>(
        r#"SELECT u.id, u.username,
                  public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  b.created_at AS blocked_at
           FROM user_blocks b
           INNER JOIN users u ON u.id = b.blocked_id
           WHERE b.blocker_id = $1
           ORDER BY b.created_at DESC, u.id"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(blocked))
}

/// PUT /api/blocks/:user_id — block someone. Their friendship and pending requests with the
/// caller end with it.
async fn block_user(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(user_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    if user_id == claims.sub {
        return Err(AppError::Validation("You cannot block yourself".into()));
    }
    enforce_block_rate_limit(&state, claims.sub).await?;

    let mut tx = state.db.begin().await?;
    blocks::lock_pair(&mut tx, claims.sub, user_id).await?;
    let count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM user_blocks WHERE blocker_id = $1")
            .bind(claims.sub)
            .fetch_one(&mut *tx)
            .await?;
    if count >= MAX_BLOCKS {
        return Err(AppError::Validation(
            "You cannot block any more people. Unblock someone first.".into(),
        ));
    }
    let exists = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND NOT is_system)",
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await?;
    if !exists {
        return Err(AppError::NotFound("User not found".into()));
    }
    sqlx::query(
        "INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(claims.sub)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    // The requests go first: an accept that is under way holds its row, so the friendship it
    // creates is there for the next statement to remove.
    let requests = sqlx::query(
        r#"DELETE FROM friend_requests
           WHERE status = 'pending'
             AND ((requester_id = $1 AND receiver_id = $2)
               OR (requester_id = $2 AND receiver_id = $1))"#,
    )
    .bind(claims.sub)
    .bind(user_id)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    let friendship_ended = super::friends::end_friendship(&mut tx, claims.sub, user_id).await?;
    tx.commit().await?;

    super::friends::notify_friend_update(&state, claims.sub).await;
    // The other person hears only of what ended for them; without that the block stays unseen.
    if friendship_ended || requests > 0 {
        super::friends::notify_friend_update(&state, user_id).await;
    }
    Ok(Json(serde_json::json!({ "message": "User blocked" })))
}

/// DELETE /api/blocks/:user_id — unblock someone. The friendship does not come back by itself.
async fn unblock_user(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(user_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_block_rate_limit(&state, claims.sub).await?;
    sqlx::query("DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2")
        .bind(claims.sub)
        .bind(user_id)
        .execute(&state.db)
        .await?;
    super::friends::notify_friend_update(&state, claims.sub).await;
    Ok(Json(serde_json::json!({ "message": "User unblocked" })))
}

async fn enforce_block_rate_limit(state: &AppState, user_id: Uuid) -> Result<(), AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("blocks:write:{user_id}"),
        BLOCK_CHANGES_PER_MINUTE,
        Duration::from_secs(60),
        "Too many block changes. Please wait and try again.",
    )
    .await
}
