//! "Tell me when someone joins": tells the members who asked for it that a voice channel got
//! company, in their open sessions and, with none open, through Web Push.

use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::errors::AppError;
use crate::services::permissions::{Permissions, ServerPermissionSnapshot};
use crate::services::web_push::{self, PushPayload};
use crate::ws::WsEvent;
use crate::AppState;

/// After a restart everybody in voice joins again; those are no arrivals.
const STARTUP_REJOIN_WINDOW: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct VoiceArrival {
    pub user_id: Uuid,
    pub username: String,
    pub avatar_url: Option<String>,
}

/// The members who asked for the channel and may hear of it now: not in Do Not Disturb, neither
/// the server nor the channel muted, not in voice themselves, and still able to see the channel.
async fn listeners(
    state: &AppState,
    server_id: Uuid,
    channel_id: Uuid,
    joined_id: Uuid,
) -> Result<Vec<Uuid>, AppError> {
    let mut listeners: Vec<Uuid> = sqlx::query_scalar(
        r#"SELECT w.user_id
           FROM voice_join_watches w
           INNER JOIN server_members sm ON sm.user_id = w.user_id AND sm.server_id = $2
           INNER JOIN users u ON u.id = w.user_id
           WHERE w.channel_id = $1
             AND w.user_id <> $3
             AND u.status <> 'dnd'
             AND u.disabled_at IS NULL
             AND NOT EXISTS (
                 SELECT 1 FROM user_blocks b
                 WHERE b.blocker_id = w.user_id AND b.blocked_id = $3
             )
             AND NOT EXISTS (
                 SELECT 1 FROM notification_mutes nm
                 WHERE nm.user_id = w.user_id
                   AND (nm.server_id = $2 OR nm.channel_id = $1)
                   AND (nm.muted_until IS NULL OR nm.muted_until > NOW())
             )"#,
    )
    .bind(channel_id)
    .bind(server_id)
    .bind(joined_id)
    .fetch_all(&state.db)
    .await?;
    listeners.retain(|user_id| !state.voice_sessions.contains_key(user_id));
    if listeners.is_empty() {
        return Ok(listeners);
    }
    let snapshot = ServerPermissionSnapshot::load(&state.db, server_id, None).await?;
    listeners.retain(|user_id| {
        snapshot
            .channel_permissions(channel_id, *user_id)
            .contains(Permissions::VIEW_SERVER)
    });
    Ok(listeners)
}

/// Who is in the channel now, the newcomer first. Invisible people are left out: naming them
/// would tell the others that they are here.
async fn company(
    state: &AppState,
    channel_id: Uuid,
    joined_id: Uuid,
) -> Result<Vec<VoiceArrival>, sqlx::Error> {
    let in_channel: Vec<Uuid> = state
        .voice_sessions
        .iter()
        .filter(|entry| *entry.value() == channel_id)
        .map(|entry| *entry.key())
        .collect();
    sqlx::query_as(
        r#"SELECT u.id AS user_id, u.username,
                  public_avatar_url(u.id, u.avatar_version, u.avatar_url) AS avatar_url
           FROM users u
           WHERE u.id = ANY($1) AND u.status NOT IN ('invisible', 'offline')
           ORDER BY u.id <> $2, u.username"#,
    )
    .bind(&in_channel)
    .bind(joined_id)
    .fetch_all(&state.db)
    .await
}

async fn channel_names(
    db: &PgPool,
    channel_id: Uuid,
) -> Result<Option<(Uuid, String, String)>, sqlx::Error> {
    sqlx::query_as(
        r#"SELECT s.id, s.name, c.name
           FROM channels c
           INNER JOIN servers s ON s.id = c.server_id
           WHERE c.id = $1"#,
    )
    .bind(channel_id)
    .fetch_optional(db)
    .await
}

async fn tell(state: &Arc<AppState>, channel_id: Uuid, joined_id: Uuid) -> Result<(), AppError> {
    let Some((server_id, server_name, channel_name)) = channel_names(&state.db, channel_id).await?
    else {
        return Ok(());
    };
    let listeners = listeners(state, server_id, channel_id, joined_id).await?;
    if listeners.is_empty() {
        return Ok(());
    }
    let people = company(state, channel_id, joined_id).await?;
    // An invisible newcomer, or one who is gone again, is no news.
    if people.first().map(|person| person.user_id) != Some(joined_id) {
        return Ok(());
    }
    for user_id in &listeners {
        crate::ws::publish_user_event(
            state,
            *user_id,
            WsEvent::VoiceChannelJoined {
                server_id,
                server_name: server_name.clone(),
                channel_id,
                channel_name: channel_name.clone(),
                people: people.clone(),
            },
        )
        .await;
    }
    web_push::notify_users(
        state.clone(),
        joined_id,
        listeners,
        PushPayload::VoiceJoin {
            sender: people[0].username.clone(),
            others: people.len() - 1,
            channel: channel_name,
            server: server_name,
            server_id,
            channel_id,
        },
    );
    Ok(())
}

/// Tells in the background that the user joined the channel. The caller leaves out those who only
/// came back after a dropped connection.
pub fn announce(state: &Arc<AppState>, channel_id: Uuid, joined_id: Uuid) {
    if state.started_at.elapsed() < STARTUP_REJOIN_WINDOW {
        return;
    }
    let state = state.clone();
    tokio::spawn(async move {
        if let Err(error) = tell(&state, channel_id, joined_id).await {
            tracing::warn!("Telling of a voice join failed: {error}");
        }
    });
}
