import { apiFetch } from './client'
import type { AuthToken, MessageWithAuthor } from './contracts'
import { buildMessageSearchQuery } from '../searchFilters'
import { withCurrentAuthors } from '../messageAuthors'
import { linkPreviewsForSending } from '../linkPreviewPreference'

export const messageApi = {
    // Message lists keep profile changes that arrive while they load (withCurrentAuthors).
    list: (channelId: string, token: AuthToken, before?: string, limit = 50) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/messages/${channelId}?limit=${limit}${before ? `&before=${before}` : ''}`,
            { token }
        )),

    after: (channelId: string, messageId: string, token: AuthToken, limit = 50) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/messages/${channelId}?after=${encodeURIComponent(messageId)}&limit=${limit}`,
            { token },
        )),

    search: (channelId: string, q: string, days: number | null, token: AuthToken) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/messages/${channelId}/search?${buildMessageSearchQuery(q, days)}`,
            { token },
        )),

    /** Searches every channel of a server that the user can see. */
    searchServer: (serverId: string, q: string, days: number | null, token: AuthToken) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/messages/servers/${serverId}/search?${buildMessageSearchQuery(q, days)}`,
            { token },
        )),

    around: (channelId: string, messageId: string, token: AuthToken, limit = 50) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(
            `/api/messages/${channelId}?around=${encodeURIComponent(messageId)}&limit=${limit}`,
            { token },
        )),

    send: (
        channelId: string,
        content: string,
        attachments: unknown,
        token: AuthToken,
        clientRequestId?: string,
        replyToMessageId?: string | null,
    ) =>
        apiFetch<MessageWithAuthor>(`/api/messages/${channelId}`, {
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

    delete: (messageId: string, token: AuthToken) =>
        apiFetch<{ message: string; id: string }>(`/api/messages/item/${messageId}`, {
            method: 'DELETE',
            token,
        }),

    edit: (messageId: string, content: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/messages/item/${messageId}`, {
            method: 'PATCH',
            body: { content },
            token,
        }),

    /** Takes the cards of linked pages off an own message, for everyone. */
    removeLinkPreviews: (messageId: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/messages/item/${messageId}/link-previews`, {
            method: 'DELETE',
            token,
        }),

    addReaction: (messageId: string, emoji: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/messages/item/${messageId}/reactions`, {
            method: 'POST',
            body: { emoji },
            token,
        }),

    removeReaction: (messageId: string, emoji: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(
            `/api/messages/item/${messageId}/reactions?emoji=${encodeURIComponent(emoji)}`,
            {
                method: 'DELETE',
                token,
            },
        ),

    listPins: (channelId: string, token: AuthToken) =>
        withCurrentAuthors(() => apiFetch<MessageWithAuthor[]>(`/api/messages/${channelId}/pins`, { token })),

    pinMessage: (channelId: string, messageId: string, token: AuthToken) =>
        apiFetch<MessageWithAuthor>(`/api/messages/${channelId}/pins`, {
            method: 'POST',
            body: { message_id: messageId },
            token,
        }),

    unpinMessage: (channelId: string, messageId: string, token: AuthToken) =>
        apiFetch<unknown>(`/api/messages/${channelId}/pins/${messageId}`, {
            method: 'DELETE',
            token,
        }),
}
