import type { NotificationChoices } from '../api/notifications'

/** A short text under the name; `expires_at` is `null` when it stays until changed. */
export interface StatusMessage {
    text: string;
    expires_at: string | null;
}

export interface User {
    id: string;
    created_at?: string;
    username: string;
    email: string;
    email_verified: boolean;
    avatar_url?: string;
    banner_url?: string | null;
    about_me?: string;
    status: 'online' | 'dnd' | 'offline' | 'invisible';
    status_message?: StatusMessage | null;
    dm_privacy?: 'everyone' | 'friends';
    google_connected?: boolean;
    has_password?: boolean;
    /** ISO date when user last changed username; used for the seven-day change limit. */
    username_changed_at?: string | null;
}

export interface Server {
    id: string;
    name: string;
    icon_url?: string;
    description?: string;
    owner_id: string;
    invite_code: string;
}

export interface ServerInvitePreview {
    id: string;
    name: string;
    icon_url?: string;
    description?: string;
    invite_code: string;
    member_count: number;
    icon_grant?: string | null;
}

export interface Channel {
    id: string;
    server_id: string;
    name: string;
    description?: string | null;
    channel_type: 'text' | 'voice';
    category?: string;
    position: number;
    my_permissions?: number;
}

export interface Attachment {
    id?: string;
    url: string;
    type?: string;
    name?: string;
    size?: number;
    sha256?: string;
}

export interface Message {
    id: string;
    channel_id: string;
    content: string;
    attachments?: Attachment[];
    reactions?: MessageReaction[];
    edited_at?: string | null;
    created_at: string;
    author: {
        user_id: string;
        username: string;
        avatar_url?: string;
        role_color?: string | null;
    };
    /** The message this one answers, as it is now; absent when it is not a reply. */
    reply_to?: MessageReply | null;
    /** Cards of the pages the message links to; absent when it has none. */
    link_previews?: LinkPreview[];
}

export interface LinkPreview {
    url: string;
    host: string;
    title: string;
    description?: string | null;
    image_url?: string | null;
}

/** What a reply shows of the message it answers. A deleted message has no id, author or preview. */
export interface MessageReply {
    id: string | null;
    author: { user_id: string; username: string } | null;
    /** Start of the text with its formatting marks, at most 120 characters. */
    preview: string;
    has_attachments: boolean;
    deleted: boolean;
}

export interface MessageReaction {
    emoji: string;
    count: number;
    reacted: boolean;
    users?: Array<{
        username: string;
    }>;
}

/**
 * Payloads of the server's WebSocket events (`WsEvent` in apps/server/src/ws/mod.rs).
 * `.github/scripts/check-ws-event-sync.mjs` fails CI when names or fields drift apart.
 */
export interface WsEventDataMap {
    /** `client_request_id` is the sender's own request id, echoed so its sessions can match their optimistic copy. */
    NewMessage: { channel_id: string; channel_type: string; message: Message; client_request_id?: string | null };
    DmRead: { channel_id: string; user_id: string; last_read_message_id: string | null };
    ChannelRead: { channel_id: string; user_id: string; last_read_at: string };
    /** What this account muted or chose changed on one of its devices. */
    NotificationChoicesUpdated: { choices: NotificationChoices };
    /** Someone joined a voice channel this account asked to hear of; `people` starts with them. */
    VoiceChannelJoined: {
        server_id: string;
        server_name: string;
        channel_id: string;
        channel_name: string;
        people: { user_id: string; username: string; avatar_url: string | null }[];
    };
    MessageDeleted: { channel_id: string; message_id: string };
    /** `message.reactions[].reacted` is computed for `viewer_id`, the user who made the change. */
    MessageUpdated: { channel_id: string; message: Message; viewer_id: string };
    MessagePinUpdated: { channel_id: string; message_id: string; pinned: boolean };
    Typing: { channel_id: string; user_id: string; username: string; is_typing: boolean };
    PresenceUpdate: { user_id: string; status: string; status_message: StatusMessage | null };
    FriendUpdate: { user_id: string };
    DmChannelsUpdated: { channel_id: string };
    /** Someone removed the user from a group; sent before the list update, without saying who. */
    DmGroupRemoved: { channel_id: string };
    MemberJoined: { server_id: string; user_id: string; username: string };
    MemberLeft: { server_id: string; user_id: string; reason?: 'left' | 'kicked' | 'banned' | 'deleted' };
    MemberRoleUpdated: { server_id: string; user_id: string };
    MemberTimeoutUpdated: { server_id: string; user_id: string; timed_out_until: string | null };
    ServerRolesUpdated: { server_id: string };
    ServerChannelsUpdated: { server_id: string };
    ServerUpdated: { server_id: string; name: string; icon_url: string | null; description: string | null };
    /** An ownership offer was made, answered or withdrawn; only its two sides get it. */
    OwnershipTransferUpdated: { server_id: string };
    VoiceStateUpdate: {
        channel_id: string | null;
        user_id: string;
        server_id: string | null;
        channel_active_since_ms: number | null;
        previous_channel_id?: string;
    };
    VoiceControlUpdate: {
        user_id: string;
        server_id: string | null;
        channel_id?: string;
        muted: boolean;
        deafened: boolean;
        server_muted: boolean;
        server_deafened: boolean;
        screen_sharing: boolean;
        camera_on: boolean;
    };
    VoiceMemberDisconnected: { channel_id: string };
    /** Sent only to the connection whose voice session another tab or device took over. */
    VoiceSessionMoved: {
        channel_id: string;
    };
    VoiceMemberMoveRequested: {
        request_id: string;
        source_channel_id: string;
        channel_id: string;
        server_id: string;
        actor_id: string;
    };
    VoiceMemberMoveResult: {
        request_id: string;
        target_user_id: string;
        channel_id: string;
        success: boolean;
        message: string;
    };
    ScreenShareViewerUpdate: {
        viewer_id: string;
        publisher_id: string;
        channel_id: string;
        server_id: string | null;
        watching: boolean;
    };
    CameraViewerUpdate: {
        viewer_id: string;
        publisher_id: string;
        channel_id: string;
        server_id: string | null;
        watching: boolean;
    };
    UserUpdated: { user: { id: string; username: string; avatar_url: string | null; banner_url: string | null; about_me?: string; status: string; status_message: StatusMessage | null } };
    Pong: { sent_at_ms: number };
}

export type WsEventType = keyof WsEventDataMap;

/** A WebSocket event as received: narrowing on `type` gives the matching `data`. */
export type WsEvent = { [K in WsEventType]: { type: K; data: WsEventDataMap[K] } }[WsEventType];
