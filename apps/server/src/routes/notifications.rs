//! Unread, mention and mute state of server channels, kept per account so every device shows
//! the same badges.

use crate::timestamp::Timestamp;
use axum::{
    extract::{Path, State},
    middleware,
    routing::{get, post, put},
    Extension, Json, Router,
};
use std::{
    collections::{hash_map::Entry, HashMap, HashSet},
    sync::Arc,
    time::Duration,
};
use uuid::Uuid;

use crate::{
    errors::AppError,
    middleware::auth::{require_auth_and_current_legal_consent, Claims},
    services::{
        notification_choices::{self, NotificationChoices, NotificationLevel},
        permissions::{self, Permissions, ServerPermissionSnapshot},
        rate_limit::enforce_rate_limit,
    },
    ws::WsEvent,
    AppState,
};

/// Counts stop here; the clients show larger numbers as "99+".
const COUNT_CAP: i64 = 99;
const MAX_MUTE_TARGETS_PER_REQUEST: usize = 200;
const MUTE_CHANGES_PER_MINUTE: usize = 60;
/// The longest mute that ends by itself.
const MAX_MUTE_MINUTES: i32 = 24 * 60;

#[derive(Debug, serde::Serialize)]
struct ChannelNotificationState {
    channel_id: Uuid,
    server_id: Uuid,
    /// Messages from other people after the read mark, at most 99.
    unread_count: i64,
    /// Mentions by name plus `@everyone`/`@here` messages after the read mark, at most 99.
    mention_count: i64,
}

#[derive(Debug, serde::Serialize)]
struct NotificationState {
    /// Only channels with something unread; a channel that is missing is read.
    channels: Vec<ChannelNotificationState>,
    #[serde(flatten)]
    choices: NotificationChoices,
}

#[derive(Debug, serde::Deserialize)]
struct MarkChannelUnreadRequest {
    /// The first message to show as unread again.
    message_id: Uuid,
}

#[derive(Debug, serde::Serialize)]
struct ChannelUnreadState {
    channel_id: Uuid,
    last_read_at: Timestamp,
    /// Messages of others from `message_id` on, as the badge counts them.
    unread_count: i64,
}

#[derive(Debug, serde::Deserialize)]
struct MarkChannelReadRequest {
    /// The newest message the client has shown; the latest message of the channel when absent.
    #[serde(default)]
    message_id: Option<Uuid>,
}

#[derive(Debug, serde::Serialize)]
struct ChannelReadState {
    channel_id: Uuid,
    last_read_at: Option<Timestamp>,
}

#[derive(Debug, serde::Serialize)]
struct ServerReadState {
    /// The channels whose read mark moved.
    channel_ids: Vec<Uuid>,
}

#[derive(Debug, serde::Deserialize)]
struct UpdateMutesRequest {
    #[serde(default)]
    server_ids: Vec<Uuid>,
    #[serde(default)]
    channel_ids: Vec<Uuid>,
    /// Direct messages and groups.
    #[serde(default)]
    dm_channel_ids: Vec<Uuid>,
    muted: bool,
    /// How long to mute; until it is turned back on when absent.
    #[serde(default)]
    minutes: Option<i32>,
}

#[derive(Debug, serde::Deserialize)]
struct UpdateServerLevelRequest {
    /// `null` follows the setting of the device again.
    level: Option<NotificationLevel>,
}

#[derive(Debug, serde::Deserialize)]
struct UpdateVoiceJoinsRequest {
    notify: bool,
}

pub fn router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    Router::new()
        .route("/state", get(get_notification_state))
        .route("/channels/{channel_id}/read", post(mark_channel_read))
        .route("/channels/{channel_id}/unread", post(mark_channel_unread))
        .route("/mutes", put(update_mutes))
        .route("/servers/{server_id}/level", put(update_server_level))
        .route("/servers/{server_id}/read", post(mark_server_read))
        .route("/channels/{channel_id}/joins", put(update_voice_joins))
        .route_layer(middleware::from_fn_with_state(
            state,
            require_auth_and_current_legal_consent,
        ))
}

/// GET /api/notifications/state — unread and mention counts of the caller's server channels and
/// what they muted. Channels the caller cannot see and messages of people they blocked are left
/// out.
async fn get_notification_state(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
) -> Result<Json<NotificationState>, AppError> {
    // A channel without a read mark counts as read up to the moment the member joined, so a
    // new member does not find the whole history unread.
    let rows = sqlx::query_as::<_, (Uuid, Uuid, i64, i64)>(
        r#"SELECT c.id, c.server_id, counts.unread, counts.mentions
           FROM channels c
           INNER JOIN server_members sm ON sm.server_id = c.server_id AND sm.user_id = $1
           LEFT JOIN channel_reads r ON r.channel_id = c.id AND r.user_id = $1
           CROSS JOIN LATERAL (SELECT COALESCE(r.last_read_at, sm.joined_at) AS at) mark
           CROSS JOIN (
               SELECT ARRAY(SELECT blocked_id FROM user_blocks WHERE blocker_id = $1) AS ids
           ) blocked
           CROSS JOIN LATERAL (
               SELECT
                   (SELECT COUNT(*) FROM (
                        SELECT 1 FROM messages m
                        WHERE m.channel_id = c.id AND m.created_at > mark.at AND m.user_id <> $1
                          AND m.user_id <> ALL(blocked.ids)
                        LIMIT $2
                    ) unread_messages) AS unread,
                   LEAST($2,
                       (SELECT COUNT(*) FROM (
                            SELECT 1 FROM message_mentions mm
                            INNER JOIN messages m ON m.id = mm.message_id
                            WHERE mm.user_id = $1 AND mm.channel_id = c.id
                              AND mm.created_at > mark.at
                              AND m.user_id <> ALL(blocked.ids)
                            LIMIT $2
                        ) named)
                       + (SELECT COUNT(*) FROM (
                            SELECT 1 FROM messages m
                            WHERE m.channel_id = c.id AND m.mention_everyone
                              AND m.created_at > mark.at AND m.user_id <> $1
                              AND m.user_id <> ALL(blocked.ids)
                            LIMIT $2
                        ) everyone)
                   ) AS mentions
           ) counts
           WHERE counts.unread > 0"#,
    )
    .bind(claims.sub)
    .bind(COUNT_CAP)
    .fetch_all(&state.db)
    .await?;

    // One permission snapshot per server that has something unread.
    let mut snapshots: HashMap<Uuid, ServerPermissionSnapshot> = HashMap::new();
    let mut channels = Vec::with_capacity(rows.len());
    for (channel_id, server_id, unread_count, mention_count) in rows {
        if let Entry::Vacant(slot) = snapshots.entry(server_id) {
            slot.insert(
                ServerPermissionSnapshot::load(&state.db, server_id, Some(&[claims.sub])).await?,
            );
        }
        let visible = snapshots[&server_id]
            .channel_permissions(channel_id, claims.sub)
            .contains(Permissions::VIEW_SERVER);
        if visible {
            channels.push(ChannelNotificationState {
                channel_id,
                server_id,
                unread_count,
                mention_count,
            });
        }
    }

    Ok(Json(NotificationState {
        channels,
        choices: notification_choices::load(&state.db, claims.sub).await?,
    }))
}

/// POST /api/notifications/channels/:channel_id/read — move the caller's read mark of a channel
/// forward. The mark is the creation time of the last message read, never the time of reading,
/// so a message that arrives while the request travels is not marked read by accident.
async fn mark_channel_read(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<MarkChannelReadRequest>,
) -> Result<Json<ChannelReadState>, AppError> {
    crate::services::rate_limit::enforce_read_mark_rate_limit(&state.redis, claims.sub).await?;

    let channel_perms =
        permissions::get_user_channel_permissions(&state.db, channel_id, claims.sub).await?;
    if !channel_perms.contains(Permissions::VIEW_SERVER) {
        return Err(AppError::Forbidden("No access to this channel".into()));
    }

    let named = match body.message_id {
        Some(message_id) => {
            sqlx::query_as::<_, (Uuid, Timestamp)>(
                "SELECT id, created_at FROM messages WHERE id = $1 AND channel_id = $2",
            )
            .bind(message_id)
            .bind(channel_id)
            .fetch_optional(&state.db)
            .await?
        }
        None => None,
    };
    // A message that was deleted meanwhile, or none named: read up to the newest message.
    let target = match named {
        Some(target) => Some(target),
        None => {
            sqlx::query_as::<_, (Uuid, Timestamp)>(
                r#"SELECT id, created_at FROM messages
                   WHERE channel_id = $1
                   ORDER BY created_at DESC
                   LIMIT 1"#,
            )
            .bind(channel_id)
            .fetch_optional(&state.db)
            .await?
        }
    };
    let Some((message_id, read_at)) = target else {
        return Ok(Json(ChannelReadState {
            channel_id,
            last_read_at: None,
        }));
    };

    // Forward only: an older request arriving late never moves the mark back.
    let moved = sqlx::query(
        r#"INSERT INTO channel_reads (user_id, channel_id, last_read_message_id, last_read_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, channel_id) DO UPDATE
               SET last_read_message_id = EXCLUDED.last_read_message_id,
                   last_read_at = EXCLUDED.last_read_at,
                   updated_at = NOW()
               WHERE channel_reads.last_read_at < EXCLUDED.last_read_at"#,
    )
    .bind(claims.sub)
    .bind(channel_id)
    .bind(message_id)
    .bind(read_at)
    .execute(&state.db)
    .await?
    .rows_affected()
        > 0;

    let last_read_at: Timestamp = if moved {
        read_at
    } else {
        sqlx::query_scalar(
            "SELECT last_read_at FROM channel_reads WHERE user_id = $1 AND channel_id = $2",
        )
        .bind(claims.sub)
        .bind(channel_id)
        .fetch_one(&state.db)
        .await?
    };
    if moved {
        // The caller's other sessions clear the same badge.
        crate::ws::publish_user_event(
            &state,
            claims.sub,
            WsEvent::ChannelRead {
                channel_id,
                user_id: claims.sub,
                last_read_at,
            },
        )
        .await;
    }

    Ok(Json(ChannelReadState {
        channel_id,
        last_read_at: Some(last_read_at),
    }))
}

/// POST /api/notifications/servers/:server_id/read — move the caller's read marks of all channels
/// they can see there to the newest message.
async fn mark_server_read(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
) -> Result<Json<ServerReadState>, AppError> {
    crate::services::rate_limit::enforce_read_mark_rate_limit(&state.redis, claims.sub).await?;
    let snapshot =
        ServerPermissionSnapshot::load(&state.db, server_id, Some(&[claims.sub])).await?;
    if !snapshot.is_member(claims.sub) {
        return Err(AppError::NotFound("Server not found".into()));
    }
    let channels = sqlx::query_scalar::<_, Uuid>("SELECT id FROM channels WHERE server_id = $1")
        .bind(server_id)
        .fetch_all(&state.db)
        .await?;
    let visible: Vec<Uuid> = channels
        .into_iter()
        .filter(|channel_id| {
            snapshot
                .channel_permissions(*channel_id, claims.sub)
                .contains(Permissions::VIEW_SERVER)
        })
        .collect();

    let moved = sqlx::query_as::<_, (Uuid, Timestamp)>(
        r#"INSERT INTO channel_reads (user_id, channel_id, last_read_message_id, last_read_at)
           SELECT $1, c.id, newest.id, newest.created_at
           FROM UNNEST($2::uuid[]) AS c(id)
           CROSS JOIN LATERAL (
               SELECT m.id, m.created_at FROM messages m
               WHERE m.channel_id = c.id
               ORDER BY m.created_at DESC
               LIMIT 1
           ) newest
           ON CONFLICT (user_id, channel_id) DO UPDATE
               SET last_read_message_id = EXCLUDED.last_read_message_id,
                   last_read_at = EXCLUDED.last_read_at,
                   updated_at = NOW()
               WHERE channel_reads.last_read_at < EXCLUDED.last_read_at
           RETURNING channel_id, last_read_at"#,
    )
    .bind(claims.sub)
    .bind(&visible)
    .fetch_all(&state.db)
    .await?;

    let mut channel_ids = Vec::with_capacity(moved.len());
    for (channel_id, last_read_at) in moved {
        crate::ws::publish_user_event(
            &state,
            claims.sub,
            WsEvent::ChannelRead {
                channel_id,
                user_id: claims.sub,
                last_read_at,
            },
        )
        .await;
        channel_ids.push(channel_id);
    }
    Ok(Json(ServerReadState { channel_ids }))
}

/// POST /api/notifications/channels/:channel_id/unread — "Mark unread": move the caller's read
/// mark back to just before a message, so the channel is unread from that message on. Only the
/// caller's own mark changes; other sessions pick it up with their next notification state.
async fn mark_channel_unread(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<MarkChannelUnreadRequest>,
) -> Result<Json<ChannelUnreadState>, AppError> {
    crate::services::rate_limit::enforce_read_mark_rate_limit(&state.redis, claims.sub).await?;

    let channel_perms =
        permissions::get_user_channel_permissions(&state.db, channel_id, claims.sub).await?;
    if !channel_perms.contains(Permissions::VIEW_SERVER) {
        return Err(AppError::Forbidden("No access to this channel".into()));
    }
    let target_at: Timestamp =
        sqlx::query_scalar("SELECT created_at FROM messages WHERE id = $1 AND channel_id = $2")
            .bind(body.message_id)
            .bind(channel_id)
            .fetch_optional(&state.db)
            .await?
            .ok_or(AppError::NotFound("Message not found".into()))?;

    // The mark lands on the message before the chosen one; for the first message of the
    // channel, just before it.
    let previous = sqlx::query_as::<_, (Uuid, Timestamp)>(
        r#"SELECT id, created_at FROM messages
           WHERE channel_id = $1 AND (created_at, id) < ($2, $3)
           ORDER BY created_at DESC, id DESC
           LIMIT 1"#,
    )
    .bind(channel_id)
    .bind(target_at)
    .bind(body.message_id)
    .fetch_optional(&state.db)
    .await?;
    let last_read_at: Timestamp = match &previous {
        Some((_, at)) => *at,
        None => {
            sqlx::query_scalar("SELECT $1::timestamptz - interval '1 microsecond'")
                .bind(target_at)
                .fetch_one(&state.db)
                .await?
        }
    };
    sqlx::query(
        r#"INSERT INTO channel_reads (user_id, channel_id, last_read_message_id, last_read_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, channel_id) DO UPDATE
               SET last_read_message_id = EXCLUDED.last_read_message_id,
                   last_read_at = EXCLUDED.last_read_at,
                   updated_at = NOW()"#,
    )
    .bind(claims.sub)
    .bind(channel_id)
    .bind(previous.map(|(id, _)| id))
    .bind(last_read_at)
    .execute(&state.db)
    .await?;

    let unread_count: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM messages
           WHERE channel_id = $1 AND created_at > $2 AND user_id <> $3
             AND user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = $3)"#,
    )
    .bind(channel_id)
    .bind(last_read_at)
    .bind(claims.sub)
    .fetch_one(&state.db)
    .await?;

    Ok(Json(ChannelUnreadState {
        channel_id,
        last_read_at,
        unread_count,
    }))
}

fn unique(ids: Vec<Uuid>) -> Vec<Uuid> {
    ids.into_iter()
        .collect::<HashSet<_>>()
        .into_iter()
        .collect()
}

async fn enforce_choice_rate_limit(state: &Arc<AppState>, user_id: Uuid) -> Result<(), AppError> {
    enforce_rate_limit(
        &state.redis,
        format!("notifications:mutes:user:{user_id}"),
        MUTE_CHANGES_PER_MINUTE,
        Duration::from_secs(60),
        "Too many notification changes. Please slow down.",
    )
    .await
}

/// The caller's current choices, also sent to their other open sessions.
async fn publish_choices(
    state: &Arc<AppState>,
    user_id: Uuid,
) -> Result<NotificationChoices, AppError> {
    let choices = notification_choices::load(&state.db, user_id).await?;
    crate::ws::publish_user_event(
        state,
        user_id,
        WsEvent::NotificationChoicesUpdated {
            choices: choices.clone(),
        },
    )
    .await;
    Ok(choices)
}

/// PUT /api/notifications/mutes — mute or unmute servers, channels and conversations, for a while
/// or until turned back on. Targets the caller is not a member of are ignored, so nothing can be
/// learned about them.
async fn update_mutes(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Json(body): Json<UpdateMutesRequest>,
) -> Result<Json<NotificationChoices>, AppError> {
    if [&body.server_ids, &body.channel_ids, &body.dm_channel_ids]
        .iter()
        .any(|ids| ids.len() > MAX_MUTE_TARGETS_PER_REQUEST)
    {
        return Err(AppError::Validation(format!(
            "At most {MAX_MUTE_TARGETS_PER_REQUEST} servers and channels per request"
        )));
    }
    if body
        .minutes
        .is_some_and(|minutes| !(1..=MAX_MUTE_MINUTES).contains(&minutes))
    {
        return Err(AppError::Validation(
            "A mute lasts between 1 minute and 24 hours".into(),
        ));
    }
    enforce_choice_rate_limit(&state, claims.sub).await?;

    let server_ids = unique(body.server_ids);
    let channel_ids = unique(body.channel_ids);
    let dm_channel_ids = unique(body.dm_channel_ids);

    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM notification_mutes WHERE user_id = $1 AND muted_until <= NOW()")
        .bind(claims.sub)
        .execute(&mut *tx)
        .await?;
    if body.muted {
        // Muting again replaces the time that is left.
        sqlx::query(
            r#"INSERT INTO notification_mutes (user_id, server_id, muted_until)
               SELECT $1, sm.server_id, NOW() + make_interval(mins => $3)
               FROM server_members sm
               WHERE sm.user_id = $1 AND sm.server_id = ANY($2)
               ON CONFLICT (user_id, server_id) WHERE server_id IS NOT NULL
                   DO UPDATE SET muted_until = EXCLUDED.muted_until"#,
        )
        .bind(claims.sub)
        .bind(&server_ids)
        .bind(body.minutes)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            r#"INSERT INTO notification_mutes (user_id, channel_id, muted_until)
               SELECT $1, c.id, NOW() + make_interval(mins => $3)
               FROM channels c
               INNER JOIN server_members sm ON sm.server_id = c.server_id AND sm.user_id = $1
               WHERE c.id = ANY($2)
               ON CONFLICT (user_id, channel_id) WHERE channel_id IS NOT NULL
                   DO UPDATE SET muted_until = EXCLUDED.muted_until"#,
        )
        .bind(claims.sub)
        .bind(&channel_ids)
        .bind(body.minutes)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            r#"INSERT INTO notification_mutes (user_id, dm_channel_id, muted_until)
               SELECT $1, dcm.channel_id, NOW() + make_interval(mins => $3)
               FROM dm_channel_members dcm
               WHERE dcm.user_id = $1 AND dcm.channel_id = ANY($2)
               ON CONFLICT (user_id, dm_channel_id) WHERE dm_channel_id IS NOT NULL
                   DO UPDATE SET muted_until = EXCLUDED.muted_until"#,
        )
        .bind(claims.sub)
        .bind(&dm_channel_ids)
        .bind(body.minutes)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            r#"DELETE FROM notification_mutes
               WHERE user_id = $1
                 AND (server_id = ANY($2) OR channel_id = ANY($3) OR dm_channel_id = ANY($4))"#,
        )
        .bind(claims.sub)
        .bind(&server_ids)
        .bind(&channel_ids)
        .bind(&dm_channel_ids)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    Ok(Json(publish_choices(&state, claims.sub).await?))
}

/// PUT /api/notifications/servers/:server_id/level — what this server notifies the caller about.
async fn update_server_level(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(server_id): Path<Uuid>,
    Json(body): Json<UpdateServerLevelRequest>,
) -> Result<Json<NotificationChoices>, AppError> {
    enforce_choice_rate_limit(&state, claims.sub).await?;
    let is_member: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2)",
    )
    .bind(server_id)
    .bind(claims.sub)
    .fetch_one(&state.db)
    .await?;
    if !is_member {
        return Err(AppError::NotFound("Server not found".into()));
    }
    match body.level {
        Some(level) => {
            sqlx::query(
                r#"INSERT INTO server_notification_levels (user_id, server_id, level)
                   VALUES ($1, $2, $3)
                   ON CONFLICT (user_id, server_id) DO UPDATE
                       SET level = EXCLUDED.level, updated_at = NOW()"#,
            )
            .bind(claims.sub)
            .bind(server_id)
            .bind(level.as_str())
            .execute(&state.db)
            .await?;
        }
        None => {
            sqlx::query(
                "DELETE FROM server_notification_levels WHERE user_id = $1 AND server_id = $2",
            )
            .bind(claims.sub)
            .bind(server_id)
            .execute(&state.db)
            .await?;
        }
    }
    Ok(Json(publish_choices(&state, claims.sub).await?))
}

/// PUT /api/notifications/channels/:channel_id/joins — "Tell me when someone joins" for a voice
/// channel the caller can see.
async fn update_voice_joins(
    State(state): State<Arc<AppState>>,
    Extension(claims): Extension<Claims>,
    Path(channel_id): Path<Uuid>,
    Json(body): Json<UpdateVoiceJoinsRequest>,
) -> Result<Json<NotificationChoices>, AppError> {
    enforce_choice_rate_limit(&state, claims.sub).await?;
    if body.notify {
        let permissions =
            permissions::get_user_channel_permissions(&state.db, channel_id, claims.sub).await?;
        if !permissions.contains(Permissions::VIEW_SERVER) {
            return Err(AppError::Forbidden("No access to this channel".into()));
        }
        let watched = sqlx::query(
            r#"INSERT INTO voice_join_watches (user_id, channel_id)
               SELECT $1, id FROM channels WHERE id = $2 AND channel_type = 'voice'
               ON CONFLICT (user_id, channel_id) DO UPDATE SET user_id = EXCLUDED.user_id"#,
        )
        .bind(claims.sub)
        .bind(channel_id)
        .execute(&state.db)
        .await?;
        if watched.rows_affected() == 0 {
            return Err(AppError::Validation("This is not a voice channel".into()));
        }
    } else {
        sqlx::query("DELETE FROM voice_join_watches WHERE user_id = $1 AND channel_id = $2")
            .bind(claims.sub)
            .bind(channel_id)
            .execute(&state.db)
            .await?;
    }
    Ok(Json(publish_choices(&state, claims.sub).await?))
}
