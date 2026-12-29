use axum::{
    extract::{Path, State},
    middleware,
    routing::{delete, get, post},
    Extension, Json, Router,
};
use std::sync::Arc;
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{require_auth_and_current_legal_consent, Claims},
    models::{status_message_for, StatusMessage},
    services::{blocks, rate_limit::enforce_rate_limit},
    ws::WsEvent,
    AppState,
};

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub struct FriendUser {
    pub id: Uuid,
    pub username: String,
    pub avatar_url: Option<String>,
    pub banner_url: Option<String>,
    pub status: String,
    pub status_message: Option<sqlx::types::Json<StatusMessage>>,
}

#[derive(Debug, serde::Serialize, sqlx::FromRow)]
pub struct FriendRequestInfo {
    pub id: Uuid,
    pub requester_id: Uuid,
    pub receiver_id: Uuid,
    pub requester_username: String,
    pub receiver_username: String,
    pub requester_avatar_url: Option<String>,
    pub receiver_avatar_url: Option<String>,
    /// A server both people are in, for an incoming request. Never the official community, where
    /// everyone is.
    pub mutual_server_name: Option<String>,
    pub status: String,
    pub created_at: crate::timestamp::Timestamp,
}

#[derive(Debug, serde::Serialize)]
pub struct FriendRequestsResponse {
    pub incoming: Vec<FriendRequestInfo>,
    pub outgoing: Vec<FriendRequestInfo>,
}

#[derive(Debug, serde::Deserialize)]
pub struct SendFriendRequestBody {
    pub username: String,
}

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route("/", get(list_friends))
        .route("/{friend_id}", delete(remove_friend))
        .route(
            "/requests",
            get(list_friend_requests).post(send_friend_request),
        )
        .route("/requests/{request_id}/accept", post(accept_friend_request))
        .route("/requests/{request_id}/reject", post(reject_friend_request))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ))
}

fn visible_presence(status: &str, has_session: bool) -> String {
    if !has_session {
        return "offline".to_string();
    }
    match status.to_ascii_lowercase().as_str() {
        "dnd" => "dnd".to_string(),
        "invisible" | "offline" => "offline".to_string(),
        _ => "online".to_string(),
    }
}

/// Tells the user's sessions to reload their friends, requests and blocks.
pub(super) async fn notify_friend_update(state: &Arc<AppState>, user_id: Uuid) {
    crate::ws::publish_user_event(state, user_id, WsEvent::FriendUpdate { user_id }).await;
}

async fn list_friends(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<Vec<FriendUser>>, AppError> {
    let rows = sqlx::query_as::<_, FriendUser>(
        r#"SELECT u.id, u.username, public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url,
                  public_banner_url(u.id, u.banner_version) AS banner_url, u.status,
                  public_status_message(u.status_text, u.status_expires_at) AS status_message
           FROM friendships f
           INNER JOIN users u
             ON u.id = CASE WHEN f.user_a = $1 THEN f.user_b ELSE f.user_a END
           WHERE f.user_a = $1 OR f.user_b = $1
           ORDER BY u.username ASC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    // Use live WebSocket sessions for online/offline; DB can be stale (tab close, crash, etc.).
    let with_presence: Vec<FriendUser> = rows
        .into_iter()
        .map(|r| {
            let status = visible_presence(&r.status, state.is_online(r.id));
            let status_message = status_message_for(&status, r.status_message);
            FriendUser {
                status,
                status_message,
                ..r
            }
        })
        .collect();

    Ok(Json(with_presence))
}

async fn list_friend_requests(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<FriendRequestsResponse>, AppError> {
    let incoming = sqlx::query_as::<_, FriendRequestInfo>(
        r#"SELECT fr.id, fr.requester_id, fr.receiver_id,
                  req.username as requester_username,
                  rec.username as receiver_username,
                  public_avatar_url(req.id, req.avatar_version, req.avatar_url) AS requester_avatar_url,
                  public_avatar_url(rec.id, rec.avatar_version, rec.avatar_url) AS receiver_avatar_url,
                  (SELECT s.name
                   FROM server_members mine
                   INNER JOIN server_members theirs ON theirs.server_id = mine.server_id
                   INNER JOIN servers s ON s.id = mine.server_id
                   WHERE mine.user_id = fr.receiver_id AND theirs.user_id = fr.requester_id
                     AND s.invite_code <> $2
                   ORDER BY GREATEST(mine.joined_at, theirs.joined_at) DESC, s.id
                   LIMIT 1) AS mutual_server_name,
                  fr.status, fr.created_at
           FROM friend_requests fr
           INNER JOIN users req ON req.id = fr.requester_id
           INNER JOIN users rec ON rec.id = fr.receiver_id
           WHERE fr.receiver_id = $1 AND fr.status = 'pending'
           ORDER BY fr.created_at DESC"#,
    )
    .bind(claims.sub)
    .bind(crate::routes::auth::DEFAULT_SERVER_INVITE_CODE)
    .fetch_all(&state.db)
    .await?;

    let outgoing = sqlx::query_as::<_, FriendRequestInfo>(
        r#"SELECT fr.id, fr.requester_id, fr.receiver_id,
                  req.username as requester_username,
                  rec.username as receiver_username,
                  public_avatar_url(req.id, req.avatar_version, req.avatar_url) AS requester_avatar_url,
                  public_avatar_url(rec.id, rec.avatar_version, rec.avatar_url) AS receiver_avatar_url,
                  NULL::text AS mutual_server_name,
                  fr.status, fr.created_at
           FROM friend_requests fr
           INNER JOIN users req ON req.id = fr.requester_id
           INNER JOIN users rec ON rec.id = fr.receiver_id
           WHERE fr.requester_id = $1 AND fr.status = 'pending'
           ORDER BY fr.created_at DESC"#,
    )
    .bind(claims.sub)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(FriendRequestsResponse { incoming, outgoing }))
}

async fn send_friend_request(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<SendFriendRequestBody>,
) -> Result<Json<serde_json::Value>, AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("friend_request:{}", claims.sub),
        5,
        std::time::Duration::from_secs(60),
        "Too many friend requests sent recently. Please slow down.",
    )
    .await?;

    let username = body.username.trim();
    if username.len() < 3 || username.len() > 32 {
        return Err(AppError::Validation(
            "Username must be 3-32 characters".into(),
        ));
    }
    let target_id =
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM users WHERE lower(username) = lower($1)")
            .bind(username)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound("User not found".into()))?;

    if target_id == claims.sub {
        return Err(AppError::Validation("You cannot add yourself".into()));
    }
    let target_is_bot = sqlx::query_scalar::<_, bool>("SELECT is_bot FROM users WHERE id = $1")
        .bind(target_id)
        .fetch_optional(&state.db)
        .await?
        .unwrap_or(false);
    if target_is_bot {
        return Err(AppError::Validation(
            "Bots cannot be added as friends".into(),
        ));
    }

    let (a, b) = if claims.sub < target_id {
        (claims.sub, target_id)
    } else {
        (target_id, claims.sub)
    };

    let already_friends = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM friendships WHERE user_a = $1 AND user_b = $2",
    )
    .bind(a)
    .bind(b)
    .fetch_one(&state.db)
    .await?;

    if already_friends > 0 {
        return Err(AppError::Validation("You are already friends".into()));
    }

    let mut tx = state.db.begin().await?;
    blocks::lock_pair(&mut tx, claims.sub, target_id).await?;
    blocks::ensure_can_befriend(&mut *tx, claims.sub, target_id).await?;
    let inserted_request_id = sqlx::query_scalar::<_, Uuid>(
        r#"INSERT INTO friend_requests (id, requester_id, receiver_id, status, created_at)
           VALUES ($1, $2, $3, 'pending', NOW())
           ON CONFLICT DO NOTHING
           RETURNING id"#,
    )
    .bind(Uuid::new_v4())
    .bind(claims.sub)
    .bind(target_id)
    .fetch_optional(&mut *tx)
    .await?;
    // Nothing is added when a request already waits, in either direction; the sender is told which.
    let status = if inserted_request_id.is_some() {
        "sent"
    } else if sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS (
               SELECT 1 FROM friend_requests
               WHERE requester_id = $1 AND receiver_id = $2 AND status = 'pending'
           )"#,
    )
    .bind(target_id)
    .bind(claims.sub)
    .fetch_one(&mut *tx)
    .await?
    {
        "already_received"
    } else {
        "already_sent"
    };
    tx.commit().await?;

    if inserted_request_id.is_some() {
        notify_friend_update(&state, claims.sub).await;
        notify_friend_update(&state, target_id).await;
    }

    Ok(Json(serde_json::json!({
        "message": if inserted_request_id.is_some() {
            "Friend request sent"
        } else {
            "A pending request already exists"
        },
        "status": status,
    })))
}

async fn accept_friend_request(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(request_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    // The row lock makes a concurrent cancel or reject either finish first (and this sees a
    // request that is no longer pending) or wait until the friendship exists.
    let mut tx = state.db.begin().await?;
    let req = sqlx::query_as::<_, (Uuid, Uuid, String)>(
        "SELECT requester_id, receiver_id, status FROM friend_requests WHERE id = $1 FOR UPDATE",
    )
    .bind(request_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound("Friend request not found".into()))?;

    let (requester_id, receiver_id, status) = req;
    if receiver_id != claims.sub {
        return Err(AppError::Forbidden(
            "Not allowed to accept this request".into(),
        ));
    }
    if status != "pending" {
        return Err(AppError::Validation("Request is not pending".into()));
    }

    sqlx::query(
        "UPDATE friend_requests SET status = 'accepted', responded_at = NOW() WHERE id = $1 AND status = 'pending'",
    )
    .bind(request_id)
    .execute(&mut *tx)
    .await?;

    let (a, b) = if requester_id < receiver_id {
        (requester_id, receiver_id)
    } else {
        (receiver_id, requester_id)
    };
    sqlx::query(
        "INSERT INTO friendships (user_a, user_b, created_at) VALUES ($1, $2, NOW()) ON CONFLICT (user_a, user_b) DO NOTHING",
    )
    .bind(a)
    .bind(b)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    notify_friend_update(&state, requester_id).await;
    notify_friend_update(&state, receiver_id).await;

    Ok(Json(
        serde_json::json!({ "message": "Friend request accepted" }),
    ))
}

async fn reject_friend_request(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(request_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    let req = sqlx::query_as::<_, (Uuid, Uuid)>(
        "SELECT requester_id, receiver_id FROM friend_requests WHERE id = $1",
    )
    .bind(request_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or(AppError::NotFound("Friend request not found".into()))?;

    let (requester_id, receiver_id) = req;
    if receiver_id != claims.sub && requester_id != claims.sub {
        return Err(AppError::Forbidden(
            "Not allowed to update this request".into(),
        ));
    }

    // Only a request that is still pending can be closed, so an accept that won the race is
    // never reported as canceled.
    let updated = sqlx::query(
        "UPDATE friend_requests SET status = 'rejected', responded_at = NOW() WHERE id = $1 AND status = 'pending'",
    )
    .bind(request_id)
    .execute(&state.db)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::Validation("Request is not pending".into()));
    }

    notify_friend_update(&state, requester_id).await;
    notify_friend_update(&state, receiver_id).await;

    Ok(Json(serde_json::json!({
        "message": if requester_id == claims.sub {
            "Friend request canceled"
        } else {
            "Friend request rejected"
        }
    })))
}

async fn remove_friend(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(friend_id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    if friend_id == claims.sub {
        return Err(AppError::Validation("You cannot remove yourself".into()));
    }

    let mut tx = state.db.begin().await?;
    if !end_friendship(&mut tx, claims.sub, friend_id).await? {
        return Err(AppError::NotFound("Friendship not found".into()));
    }
    tx.commit().await?;

    // Clean up any stale pending requests between the same users.
    sqlx::query(
        r#"DELETE FROM friend_requests
           WHERE status = 'pending'
             AND ((requester_id = $1 AND receiver_id = $2)
               OR (requester_id = $2 AND receiver_id = $1))"#,
    )
    .bind(claims.sub)
    .bind(friend_id)
    .execute(&state.db)
    .await?;

    notify_friend_update(&state, claims.sub).await;
    notify_friend_update(&state, friend_id).await;

    Ok(Json(serde_json::json!({ "message": "Friend removed" })))
}

/// Ends the friendship of two people, if there is one.
pub(super) async fn end_friendship(
    tx: &mut sqlx::PgConnection,
    user_id: Uuid,
    other_id: Uuid,
) -> Result<bool, sqlx::Error> {
    let (a, b) = (user_id.min(other_id), user_id.max(other_id));
    let removed = sqlx::query("DELETE FROM friendships WHERE user_a = $1 AND user_b = $2")
        .bind(a)
        .bind(b)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if removed == 0 {
        return Ok(false);
    }

    // Earlier messages stop counting as an invitation to reply; see `dm_friendship_ends`.
    sqlx::query(
        r#"INSERT INTO dm_friendship_ends (user_a, user_b, ended_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (user_a, user_b) DO UPDATE SET ended_at = EXCLUDED.ended_at"#,
    )
    .bind(a)
    .bind(b)
    .execute(&mut *tx)
    .await?;
    Ok(true)
}
