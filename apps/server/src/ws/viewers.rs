//! Who watches whose screen share or enlarged camera in a voice channel.
//!
//! Entries are short-lived voice presence, kept per medium: someone can share a screen and have a
//! camera on at the same time, each with its own viewers.

use std::sync::Arc;

use dashmap::DashMap;
use uuid::Uuid;

use super::WsEvent;
use crate::AppState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum WatchedMedia {
    Screen,
    Camera,
}

impl WatchedMedia {
    pub(crate) const ALL: [Self; 2] = [Self::Screen, Self::Camera];

    /// `(viewer, publisher)` pairs of this medium.
    pub(crate) fn viewers(self, state: &AppState) -> &DashMap<(Uuid, Uuid), ()> {
        match self {
            Self::Screen => &state.screen_share_viewers,
            Self::Camera => &state.camera_viewers,
        }
    }

    pub(crate) fn event(
        self,
        (viewer_id, publisher_id): (Uuid, Uuid),
        channel_id: Uuid,
        server_id: Option<Uuid>,
        watching: bool,
    ) -> WsEvent {
        match self {
            Self::Screen => WsEvent::ScreenShareViewerUpdate {
                viewer_id,
                publisher_id,
                channel_id,
                server_id,
                watching,
            },
            Self::Camera => WsEvent::CameraViewerUpdate {
                viewer_id,
                publisher_id,
                channel_id,
                server_id,
                watching,
            },
        }
    }
}

/// Drops everything a user watched and everyone who watched them, without announcing it: clients
/// clear these with the user's departure from voice.
pub(crate) fn forget_user(state: &AppState, user_id: Uuid) {
    for media in WatchedMedia::ALL {
        media.viewers(state).retain(|(viewer_id, publisher_id), _| {
            *viewer_id != user_id && *publisher_id != user_id
        });
    }
}

/// The publisher stopped this medium but stays in voice.
pub(super) async fn clear_for_publisher(
    state: &Arc<AppState>,
    media: WatchedMedia,
    publisher_id: Uuid,
    channel_id: Uuid,
    server_id: Option<Uuid>,
) {
    let pairs = media
        .viewers(state)
        .iter()
        .map(|entry| *entry.key())
        .filter(|pair| pair.1 == publisher_id)
        .collect::<Vec<_>>();
    for pair in pairs {
        if media.viewers(state).remove(&pair).is_some() {
            super::publish_event(state, media.event(pair, channel_id, server_id, false)).await;
        }
    }
}
