import { apiFetch } from './client'
import type { ServerNotificationPreference } from '../notificationPreferences'
import type { AuthToken } from './contracts'

export interface ChannelNotificationState {
    channel_id: string
    server_id: string
    /** Messages from other people after the read mark, at most 99. */
    unread_count: number
    /** Mentions after the read mark, at most 99. */
    mention_count: number
}

export interface NotificationChoices {
    muted_server_ids: string[]
    muted_channel_ids: string[]
    /** Direct messages and groups. */
    muted_dm_channel_ids?: string[]
    /** Seconds until a mute ends, by server, channel or conversation id; the others last until turned back on. */
    mute_seconds_left?: Record<string, number>
    server_levels?: Record<string, ServerNotificationPreference>
    /** Voice channels whose joins the user wants to hear of. */
    voice_join_channel_ids?: string[]
}

export interface MuteTargets {
    server_ids?: string[]
    channel_ids?: string[]
    dm_channel_ids?: string[]
}

export interface NotificationState extends NotificationChoices {
    /** Only channels with something unread; a channel that is missing is read. */
    channels: ChannelNotificationState[]
}

export const notificationApi = {
    getState: (token: AuthToken) =>
        apiFetch<NotificationState>('/api/notifications/state', { token }),

    /** Moves the read mark of a server channel forward, to `messageId` or to its newest message. */
    markChannelRead: (channelId: string, messageId: string | undefined, token: AuthToken) =>
        apiFetch<{ channel_id: string; last_read_at: string | null }>(
            `/api/notifications/channels/${encodeURIComponent(channelId)}/read`,
            { method: 'POST', body: messageId ? { message_id: messageId } : {}, token },
        ),

    /** "Mark unread": the channel is unread again from `messageId` on. */
    markChannelUnread: (channelId: string, messageId: string, token: AuthToken) =>
        apiFetch<{ channel_id: string; last_read_at: string; unread_count: number }>(
            `/api/notifications/channels/${encodeURIComponent(channelId)}/unread`,
            { method: 'POST', body: { message_id: messageId }, token },
        ),

    /** "Mark all as read": the read marks of all text channels of the server that the user can see. */
    markServerRead: (serverId: string, token: AuthToken) =>
        apiFetch<{ channel_ids: string[] }>(
            `/api/notifications/servers/${encodeURIComponent(serverId)}/read`,
            { method: 'POST', token },
        ),

    /** `minutes` is how long to mute; null: until turned back on. */
    setMutes: (targets: MuteTargets, muted: boolean, token: AuthToken, minutes: number | null = null) =>
        apiFetch<NotificationChoices>('/api/notifications/mutes', {
            method: 'PUT',
            body: { ...targets, muted, minutes },
            token,
        }),

    /** "Tell me when someone joins" for a voice channel. */
    setVoiceJoins: (channelId: string, notify: boolean, token: AuthToken) =>
        apiFetch<NotificationChoices>(`/api/notifications/channels/${encodeURIComponent(channelId)}/joins`, {
            method: 'PUT',
            body: { notify },
            token,
        }),

    /** null: the same as the user's own setting. */
    setServerLevel: (serverId: string, level: ServerNotificationPreference | null, token: AuthToken) =>
        apiFetch<NotificationChoices>(`/api/notifications/servers/${encodeURIComponent(serverId)}/level`, {
            method: 'PUT',
            body: { level },
            token,
        }),
}
