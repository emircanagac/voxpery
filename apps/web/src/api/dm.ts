import { apiFetch } from './client'
import type { AuthToken, DmChannel, DmReadState, MessageWithAuthor } from './contracts'
import { buildMessageSearchQuery } from '../searchFilters'
import { withCurrentAuthors } from '../messageAuthors'
import { linkPreviewsForSending } from '../linkPreviewPreference'

export const dmApi = {
    listChannels: (token: AuthToken) =>
        apiFetch<DmChannel[]>('/api/dm/channels', { token }),

    getOrCreateChannel: (peerId: string, token: AuthToken) =>
        apiFetch<DmChannel>(`/api/dm/channels/${peerId}`, {
            method: 'POST',
            token,
        }),

    hideChannel: (channelId: string, token: AuthToken) =>
        apiFetch<void>(`/api/dm/channels/${channelId}/hide`, {
            method: 'POST',
            token,
        }),

    updateChannelPreferences: (channelId: string, pinned: boolean, token: AuthToken) =>
        apiFetch<{ pinned: boolean }>(`/api/dm/channels/${channelId}/preferences`, {
            method: 'PATCH',
            body: { pinned },
            token,
        }),

    // Message lists keep profile changes that arrive while they load (withCurrentAuthors).
    listMessages: (channelId: string, token: AuthToken, before?: string) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/dm/messages/${channelId}${before ? `?before=${before}` : ''}`,
            { token },
        )),

    messagesAround: (channelId: string, messageId: string, token: AuthToken, limit = 50) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/dm/messages/${channelId}?around=${encodeURIComponent(messageId)}&limit=${limit}`,
            { token },
        )),

    messagesAfter: (channelId: string, messageId: string, token: AuthToken, limit = 50) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/dm/messages/${channelId}?after=${encodeURIComponent(messageId)}&limit=${limit}`,
            { token },
        )),

    searchMessages: (channelId: string, q: string, days: number | null, token: AuthToken) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/dm/messages/${channelId}/search?${buildMessageSearchQuery(q, days)}`,
            { token },
        )),

    sendMessage: (
        channelId: string,
        content: string,
        attachments: unknown,
        token: AuthToken,
        clientRequestId?: string,
        replyToMessageId?: string | null,
    ) =>
        apiFetch<MessageWithAuthor>(`/api/dm/messages/${channelId}`, {
            method: 'POST',
            body: {
                content,
                attachments,
                client_request_id: clientRequestId,
                reply_to_message_id: replyToMessageId ?? undefined,
                link_previews: linkPreviewsForSending(),
            },
            token,
        }),

    editMessage: (messageId: string, content: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/dm/messages/item/${messageId}`, {
            method: 'PATCH',
            body: { content },
            token,
        }),

    deleteMessage: (messageId: string, token: AuthToken) =>
        apiFetch<void>(`/api/dm/messages/item/${messageId}`, {
            method: 'DELETE',
            token,
        }),

    /** Takes the cards of linked pages off an own message, for everyone. */
    removeLinkPreviews: (messageId: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/dm/messages/item/${messageId}/link-previews`, {
            method: 'DELETE',
            token,
        }),

    addReaction: (messageId: string, emoji: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/dm/messages/item/${messageId}/reactions`, {
            method: 'POST',
            body: { emoji },
            token,
        }),

    removeReaction: (messageId: string, emoji: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(
            `/api/dm/messages/item/${messageId}/reactions?emoji=${encodeURIComponent(emoji)}`,
            {
                method: 'DELETE',
                token,
            },
        ),

    readState: (channelId: string, token: AuthToken) =>
        apiFetch<DmReadState>(`/api/dm/channels/${channelId}/read-state`, { token }),

    markRead: (channelId: string, token: AuthToken) =>
        apiFetch<void>(`/api/dm/channels/${channelId}/read`, {
            method: 'POST',
            token,
        }),

    listPins: (channelId: string, token: AuthToken) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(`/api/dm/channels/${channelId}/pins`, { token })),

    pinMessage: (channelId: string, messageId: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/dm/channels/${channelId}/pins`, {
            method: 'POST',
            body: { message_id: messageId },
            token,
        }),

    unpinMessage: (channelId: string, messageId: string, token: AuthToken) =>
        apiFetch<unknown>(`/api/dm/channels/${channelId}/pins/${messageId}`, {
            method: 'DELETE',
            token,
        }),
}
