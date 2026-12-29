pub mod access;
mod audience;
pub mod bus;
pub mod cluster;
pub mod handler;
pub(crate) mod viewers;
mod voice_commands;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::models::{MessageWithAuthor, StatusMessage};

pub use audience::BroadcastEvent;
pub(crate) use bus::publish_deleted_channel_event;
pub use bus::{
    publish_cluster_update, publish_event, publish_user_event, recheck_user_sessions, SessionQueue,
};
pub(crate) use voice_commands::{
    sync_voice_moderation_after_out_of_voice_change, voice_channel_in_server,
};

/// Events sent over WebSocket connections.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", content = "data")]
pub enum WsEvent {
    /// A new message was sent in a channel.
    NewMessage {
        channel_id: Uuid,
        channel_type: String,
        message: MessageWithAuthor,
        /// The sender's own request id, so the sender's sessions can match their pending copy.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        client_request_id: Option<String>,
    },
    /// A DM channel was read by one session for the current user.
    DmRead {
        channel_id: Uuid,
        user_id: Uuid,
        last_read_message_id: Option<Uuid>,
    },
    /// A server channel was read by one session of the current user; `last_read_at` is the
    /// creation time of the last message read.
    ChannelRead {
        channel_id: Uuid,
        user_id: Uuid,
        last_read_at: crate::timestamp::Timestamp,
    },
    /// The current user changed what is muted or a server's notification level on one device.
    NotificationChoicesUpdated {
        choices: crate::services::notification_choices::NotificationChoices,
    },
    /// Someone joined a voice channel the current user asked to hear about.
    VoiceChannelJoined {
        server_id: Uuid,
        server_name: String,
        channel_id: Uuid,
        channel_name: String,
        /// Who is in the channel now, the newcomer first.
        people: Vec<crate::services::voice_join_notices::VoiceArrival>,
    },
    /// A message was deleted in a server channel.
    MessageDeleted { channel_id: Uuid, message_id: Uuid },
    /// A message was edited or its reactions changed, in a server channel or a DM.
    MessageUpdated {
        channel_id: Uuid,
        message: MessageWithAuthor,
        /// The user who made the change; `message.reactions[].reacted` is computed for them, so
        /// other recipients keep their own `reacted` flags.
        viewer_id: Uuid,
    },
    /// A message was pinned in a channel or conversation, or its pin was removed.
    MessagePinUpdated {
        channel_id: Uuid,
        message_id: Uuid,
        pinned: bool,
    },
    /// A user started/stopped typing.
    Typing {
        channel_id: Uuid,
        user_id: Uuid,
        username: String,
        is_typing: bool,
    },
    /// User presence update.
    PresenceUpdate {
        user_id: Uuid,
        status: String,
        /// Absent when the user has none or looks offline.
        #[serde(default)]
        status_message: Option<StatusMessage>,
    },
    /// Friend list/request state changed for a user.
    FriendUpdate { user_id: Uuid },
    /// A group DM this user is (or was) in was created, renamed or changed members, or the other
    /// member of a one-to-one DM deleted their account; reload the DM list.
    DmChannelsUpdated { channel_id: Uuid },
    /// User joined a server.
    MemberJoined {
        server_id: Uuid,
        user_id: Uuid,
        username: String,
    },
    /// User left a server.
    MemberLeft {
        server_id: Uuid,
        user_id: Uuid,
        /// Only set on the event sent directly to the removed account: "left", "kicked", "banned"
        /// or "deleted". Broadcasts to other members never say why someone left.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    /// Member role was updated.
    MemberRoleUpdated { server_id: Uuid, user_id: Uuid },
    /// A member's timeout started, changed or ended (`timed_out_until` is None when cleared).
    MemberTimeoutUpdated {
        server_id: Uuid,
        user_id: Uuid,
        timed_out_until: Option<crate::timestamp::Timestamp>,
    },
    /// Server roles (name/color/permissions/order) changed; clients should refresh derived UI.
    ServerRolesUpdated { server_id: Uuid },
    /// Server channels/categories/overrides changed; clients should refresh visible channel tree.
    ServerChannelsUpdated { server_id: Uuid },
    /// A server's name, icon or description changed; members update their server list.
    /// Carries only what every member can see (no invite code).
    ServerUpdated {
        server_id: Uuid,
        name: String,
        icon_url: Option<String>,
        description: Option<String>,
    },
    /// An ownership offer was made, answered or withdrawn; sent only to the owner who made it and
    /// the member it was made to, who reload it.
    OwnershipTransferUpdated { server_id: Uuid },
    /// Voice channel state update.
    VoiceStateUpdate {
        channel_id: Option<Uuid>, // None if left voice
        user_id: Uuid,
        server_id: Option<Uuid>, // server that owns the channel; None if left voice
        channel_active_since_ms: Option<u64>, // Same for every client while the voice channel remains non-empty
        /// Channel the user left (leaving or switching), so delivery can respect who may view it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        previous_channel_id: Option<Uuid>,
    },
    /// Voice control state update (mute/deafen).
    VoiceControlUpdate {
        user_id: Uuid,
        server_id: Option<Uuid>,
        /// The voice channel this update concerns; recipients must be able to view it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        channel_id: Option<Uuid>,
        muted: bool,
        deafened: bool,
        server_muted: bool,
        server_deafened: bool,
        screen_sharing: bool,
        camera_on: bool,
    },
    /// Sent only to the connection whose voice session another tab or device of the same
    /// account took over; that connection leaves voice without ending the session.
    VoiceSessionMoved { channel_id: Uuid },
    /// A moderator ended the current user's voice session.
    VoiceMemberDisconnected { channel_id: Uuid },
    /// A moderator requested that the current user join another voice channel.
    VoiceMemberMoveRequested {
        request_id: Uuid,
        source_channel_id: Uuid,
        channel_id: Uuid,
        server_id: Uuid,
        actor_id: Uuid,
    },
    /// Final result of a moderator-requested voice move, delivered to the actor.
    VoiceMemberMoveResult {
        request_id: Uuid,
        target_user_id: Uuid,
        channel_id: Uuid,
        success: bool,
        message: String,
    },
    /// A voice participant started or stopped watching another participant's active screen share.
    ScreenShareViewerUpdate {
        viewer_id: Uuid,
        publisher_id: Uuid,
        channel_id: Uuid,
        server_id: Option<Uuid>,
        watching: bool,
    },
    /// A voice participant enlarged another participant's camera, or made it small again.
    CameraViewerUpdate {
        viewer_id: Uuid,
        publisher_id: Uuid,
        channel_id: Uuid,
        server_id: Option<Uuid>,
        watching: bool,
    },
    /// User profile details updated (safe public subset only).
    UserUpdated {
        user: crate::models::UserBroadcastProfile,
    },
    /// Pong response for latency measurement.
    Pong { sent_at_ms: u64 },
}

#[cfg(test)]
mod tests {
    use super::{WsClientMessage, WsEvent};
    use uuid::Uuid;

    #[test]
    fn serializes_screen_share_viewer_updates() {
        let viewer_id = Uuid::new_v4();
        let publisher_id = Uuid::new_v4();
        let channel_id = Uuid::new_v4();
        let server_id = Uuid::new_v4();
        let event = WsEvent::ScreenShareViewerUpdate {
            viewer_id,
            publisher_id,
            channel_id,
            server_id: Some(server_id),
            watching: true,
        };

        let json = serde_json::to_value(event).expect("viewer update serializes");
        assert_eq!(json["type"], "ScreenShareViewerUpdate");
        assert_eq!(json["data"]["viewer_id"], viewer_id.to_string());
        assert_eq!(json["data"]["publisher_id"], publisher_id.to_string());
        assert_eq!(json["data"]["channel_id"], channel_id.to_string());
        assert_eq!(json["data"]["server_id"], server_id.to_string());
        assert_eq!(json["data"]["watching"], true);
    }

    #[test]
    fn parses_screen_share_viewer_subscription_request() {
        let publisher_id = Uuid::new_v4();
        let payload = format!(
            r#"{{"type":"SetScreenShareWatching","data":{{"publisher_user_id":"{publisher_id}","watching":true}}}}"#,
        );

        let message = serde_json::from_str::<WsClientMessage>(&payload)
            .expect("viewer subscription request parses");
        assert!(matches!(
            message,
            WsClientMessage::SetScreenShareWatching {
                publisher_user_id,
                watching: true,
            } if publisher_user_id == publisher_id
        ));
    }

    #[test]
    fn parses_voice_member_move_request_with_reason() {
        let request_id = Uuid::new_v4();
        let target_user_id = Uuid::new_v4();
        let channel_id = Uuid::new_v4();
        let payload = format!(
            r#"{{"type":"MoveVoiceMember","data":{{"request_id":"{request_id}","target_user_id":"{target_user_id}","channel_id":"{channel_id}","reason":"Requested support"}}}}"#,
        );

        let message = serde_json::from_str::<WsClientMessage>(&payload)
            .expect("voice member move request parses");
        assert!(matches!(
            message,
            WsClientMessage::MoveVoiceMember {
                request_id: Some(parsed_request),
                target_user_id: parsed_target,
                channel_id: parsed_channel,
                reason: Some(reason),
            } if parsed_request == request_id
                && parsed_target == target_user_id
                && parsed_channel == channel_id
                && reason == "Requested support"
        ));
    }

    #[test]
    fn serializes_targeted_voice_member_move_event() {
        let request_id = Uuid::new_v4();
        let source_channel_id = Uuid::new_v4();
        let channel_id = Uuid::new_v4();
        let server_id = Uuid::new_v4();
        let actor_id = Uuid::new_v4();
        let event = WsEvent::VoiceMemberMoveRequested {
            request_id,
            source_channel_id,
            channel_id,
            server_id,
            actor_id,
        };

        let json = serde_json::to_value(event).expect("voice member move event serializes");
        assert_eq!(json["type"], "VoiceMemberMoveRequested");
        assert_eq!(json["data"]["request_id"], request_id.to_string());
        assert_eq!(
            json["data"]["source_channel_id"],
            source_channel_id.to_string()
        );
        assert_eq!(json["data"]["channel_id"], channel_id.to_string());
        assert_eq!(json["data"]["server_id"], server_id.to_string());
        assert_eq!(json["data"]["actor_id"], actor_id.to_string());
    }
}

impl WsClientMessage {
    /// Bots follow text channels; voice needs a LiveKit client and stays with people.
    pub fn allowed_for_bots(&self) -> bool {
        matches!(
            self,
            Self::Subscribe { .. }
                | Self::Unsubscribe { .. }
                | Self::Typing { .. }
                | Self::Ping { .. }
        )
    }
}

/// Client-to-server WebSocket messages.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", content = "data")]
pub enum WsClientMessage {
    /// Subscribe to events for specific channels.
    Subscribe { channel_ids: Vec<Uuid> },
    /// Unsubscribe from channels.
    Unsubscribe { channel_ids: Vec<Uuid> },
    /// Typing indicator.
    Typing { channel_id: Uuid, is_typing: bool },
    /// Join a voice channel.
    JoinVoice {
        channel_id: Uuid,
        #[serde(default)]
        participant_sid: Option<String>,
    },
    /// Leave voice channel.
    LeaveVoice,
    /// Disconnect another member from voice (server moderation).
    DisconnectVoiceMember {
        target_user_id: Uuid,
        #[serde(default)]
        reason: Option<String>,
    },
    /// Move another member to a voice channel in the same server.
    MoveVoiceMember {
        #[serde(default)]
        request_id: Option<Uuid>,
        target_user_id: Uuid,
        channel_id: Uuid,
        #[serde(default)]
        reason: Option<String>,
    },
    /// Report whether a requested client-side LiveKit room switch completed.
    AcknowledgeVoiceMemberMove {
        request_id: Uuid,
        success: bool,
        #[serde(default)]
        error: Option<String>,
    },
    /// Update voice controls.
    SetVoiceControl {
        #[serde(default)]
        target_user_id: Option<Uuid>,
        muted: bool,
        deafened: bool,
        screen_sharing: bool,
        camera_on: bool,
        #[serde(default)]
        reason: Option<String>,
    },
    /// Opt in or out of receiving an active participant's screen share.
    SetScreenShareWatching {
        publisher_user_id: Uuid,
        watching: bool,
    },
    /// Say that a participant's camera is shown enlarged or in fullscreen, or no longer is.
    SetCameraWatching {
        publisher_user_id: Uuid,
        watching: bool,
    },
    /// Ping request for latency measurement.
    Ping { sent_at_ms: u64 },
}
