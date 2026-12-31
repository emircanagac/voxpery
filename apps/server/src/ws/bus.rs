use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

use futures::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, Notify};
use uuid::Uuid;

use crate::services::{permissions::ServerPermissionSnapshot, redact::ShortId};
use crate::AppState;

use super::cluster::{self, ClusterUpdate};
use super::{BroadcastEvent, WsEvent};

const WS_EVENTS_CHANNEL: &str = "voxpery:ws-events:v1";

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "scope", rename_all = "snake_case")]
enum WsBusEnvelope {
    Broadcast {
        origin: Uuid,
        event: WsEvent,
    },
    User {
        origin: Uuid,
        user_id: Uuid,
        event: WsEvent,
    },
    Cluster {
        origin: Uuid,
        update: ClusterUpdate,
    },
}

/// The events addressed to one connection.
#[derive(Clone)]
pub struct SessionQueue {
    sender: mpsc::Sender<WsEvent>,
    overflowed: Arc<AtomicBool>,
    session_check: Arc<Notify>,
}

impl SessionQueue {
    pub fn new(sender: mpsc::Sender<WsEvent>) -> Self {
        Self {
            sender,
            overflowed: Arc::new(AtomicBool::new(false)),
            session_check: Arc::new(Notify::new()),
        }
    }

    /// Asks the connection to check its session now.
    pub fn request_session_check(&self) {
        self.session_check.notify_one();
    }

    /// Completes when the session of this connection may have ended and must be checked now.
    pub async fn session_check_requested(&self) {
        self.session_check.notified().await;
    }

    pub fn is_closed(&self) -> bool {
        self.sender.is_closed()
    }

    /// Returns false when the queue is full: the event is dropped instead of buffered without
    /// bound, and the connection is marked so its client reloads what it missed.
    fn deliver(&self, event: WsEvent) -> bool {
        if let Err(mpsc::error::TrySendError::Full(_)) = self.sender.try_send(event) {
            self.overflowed.store(true, Ordering::Relaxed);
            return false;
        }
        true
    }

    pub fn has_overflowed(&self) -> bool {
        self.overflowed.load(Ordering::Relaxed)
    }
}

fn deliver_user_event(state: &AppState, user_id: Uuid, event: WsEvent) {
    if let Some(sessions) = state.sessions.get(&user_id) {
        for session in sessions.iter() {
            if !session.deliver(event.clone()) {
                tracing::debug!(
                    "WebSocket queue full for user {}; event dropped",
                    ShortId(user_id)
                );
            }
        }
    }
}

/// The device that made the change gets this long to receive its answer first: it signs out or
/// switches to its new session by itself.
const SESSION_CHECK_DELAY: Duration = Duration::from_secs(2);

/// Makes every connection of the user check its session after sign-ins were ended (a changed
/// password, for example), instead of waiting for the periodic check.
pub fn recheck_user_sessions(state: &Arc<AppState>, user_id: Uuid) {
    recheck_user_sessions_after(state, user_id, SESSION_CHECK_DELAY);
}

/// [`recheck_user_sessions`] for sign-ins ended from another device, which need no time to end.
pub fn recheck_user_sessions_now(state: &Arc<AppState>, user_id: Uuid) {
    recheck_user_sessions_after(state, user_id, Duration::ZERO);
}

fn recheck_user_sessions_after(state: &Arc<AppState>, user_id: Uuid, delay: Duration) {
    // The wait alone does not keep the state of a server that is going away.
    let state = Arc::downgrade(state);
    tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        let Some(state) = state.upgrade() else {
            return;
        };
        recheck_local_sessions(&state, user_id);
        publish_cluster_update(&state, ClusterUpdate::SessionsEnded { user_id }).await;
    });
}

pub(super) fn recheck_local_sessions(state: &AppState, user_id: Uuid) {
    if let Some(sessions) = state.sessions.get(&user_id) {
        for session in sessions.iter() {
            session.request_session_check();
        }
    }
}

async fn publish_envelope(state: &AppState, envelope: WsBusEnvelope) {
    let payload = match serde_json::to_string(&envelope) {
        Ok(payload) => payload,
        Err(e) => {
            tracing::warn!("Failed to serialize WS bus envelope: {}", e);
            return;
        }
    };

    let mut conn = match state.redis.connection().await {
        Ok(conn) => conn,
        Err(e) => {
            tracing::warn!(
                "Failed to open Redis connection for WS event publish: {}",
                e
            );
            return;
        }
    };

    let publish_result: Result<i64, redis::RedisError> = redis::cmd("PUBLISH")
        .arg(WS_EVENTS_CHANNEL)
        .arg(payload)
        .query_async(&mut conn)
        .await;
    if let Err(e) = publish_result {
        tracing::warn!("Failed to publish WS event to Redis: {}", e);
    }
}

/// Sends a state change that has no client event to the other backend instances.
pub async fn publish_cluster_update(state: &AppState, update: ClusterUpdate) {
    publish_envelope(
        state,
        WsBusEnvelope::Cluster {
            origin: state.instance_id,
            update,
        },
    )
    .await;
}

pub async fn publish_event(state: &Arc<AppState>, event: WsEvent) {
    publish_broadcast(state, BroadcastEvent::new(event)).await;
}

/// Publishes a voice event about a channel that was just deleted. Other instances cannot see who
/// was allowed to view it, so there only `ServerChannelsUpdated` arrives.
pub(crate) async fn publish_deleted_channel_event(
    state: &Arc<AppState>,
    event: WsEvent,
    server: Arc<ServerPermissionSnapshot>,
) {
    publish_broadcast(state, BroadcastEvent::for_deleted_channel(event, server)).await;
}

async fn publish_broadcast(state: &Arc<AppState>, shared: BroadcastEvent) {
    let event = shared.event().clone();
    let _ = state.tx.send(shared);
    publish_envelope(
        state,
        WsBusEnvelope::Broadcast {
            origin: state.instance_id,
            event,
        },
    )
    .await;
}

pub async fn publish_user_event(state: &Arc<AppState>, user_id: Uuid, event: WsEvent) {
    deliver_user_event(state, user_id, event.clone());
    publish_envelope(
        state,
        WsBusEnvelope::User {
            origin: state.instance_id,
            user_id,
            event,
        },
    )
    .await;
}

pub fn spawn_redis_event_bridge(state: Arc<AppState>) {
    tokio::spawn(async move {
        loop {
            let mut pubsub = match state.redis.client().get_async_pubsub().await {
                Ok(pubsub) => pubsub,
                Err(e) => {
                    tracing::warn!("Failed to open Redis Pub/Sub for WS events: {}", e);
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    continue;
                }
            };

            if let Err(e) = pubsub.subscribe(WS_EVENTS_CHANNEL).await {
                tracing::warn!("Failed to subscribe to WS event bus: {}", e);
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }

            tracing::info!(
                "WS event bus subscribed on {} for instance {}",
                WS_EVENTS_CHANNEL,
                state.instance_id
            );

            let mut stream = pubsub.on_message();
            while let Some(message) = stream.next().await {
                let payload: String = match message.get_payload() {
                    Ok(payload) => payload,
                    Err(e) => {
                        tracing::warn!("Failed to read WS event bus payload: {}", e);
                        continue;
                    }
                };

                let envelope: WsBusEnvelope = match serde_json::from_str(&payload) {
                    Ok(envelope) => envelope,
                    Err(e) => {
                        tracing::warn!("Failed to parse WS event bus payload: {}", e);
                        continue;
                    }
                };

                match envelope {
                    WsBusEnvelope::Broadcast { origin, event } => {
                        if origin != state.instance_id {
                            cluster::apply_peer_event(&state, origin, &event);
                            let _ = state.tx.send(BroadcastEvent::new(event));
                        }
                    }
                    WsBusEnvelope::User {
                        origin,
                        user_id,
                        event,
                    } => {
                        if origin != state.instance_id {
                            deliver_user_event(&state, user_id, event);
                        }
                    }
                    WsBusEnvelope::Cluster { origin, update } => {
                        if origin != state.instance_id {
                            cluster::apply_update(&state, origin, update);
                        }
                    }
                }
            }

            tracing::warn!("WS event bus stream ended; reconnecting");
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_session_queue_marks_the_connection() {
        let (sender, _receiver) = mpsc::channel(1);
        let session = SessionQueue::new(sender);
        let event = WsEvent::FriendUpdate {
            user_id: Uuid::new_v4(),
        };
        assert!(session.deliver(event.clone()));
        assert!(!session.has_overflowed());
        assert!(!session.deliver(event));
        assert!(session.has_overflowed());
    }
}
