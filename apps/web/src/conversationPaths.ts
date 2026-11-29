import { ROUTES } from './routes'

/** Where a server channel, or one message in it, lives in the address bar. */
export type ConversationTarget = { serverId: string; channelId: string; messageId?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `/servers/<server>/<channel>` or `/servers/<server>/<channel>/<message>`. */
export function conversationPath({ serverId, channelId, messageId }: ConversationTarget): string {
    const parts = [ROUTES.servers, encodeURIComponent(serverId), encodeURIComponent(channelId)]
    if (messageId) parts.push(encodeURIComponent(messageId))
    return parts.join('/')
}

/** The full link to share or bookmark a message, for this site's origin. */
export function messageLink(target: ConversationTarget & { messageId: string }, origin = window.location.origin): string {
    return `${origin}${conversationPath(target)}`
}

/**
 * Reads a server channel address. Ids are UUIDs; anything else (a typo, an old bookmark) is not a
 * conversation address and the app falls back to the last channel.
 */
export function parseConversationPath(pathname: string): ConversationTarget | null {
    const prefix = `${ROUTES.servers}/`
    if (!pathname.startsWith(prefix)) return null
    const [serverId, channelId, messageId, ...rest] = pathname.slice(prefix.length).split('/').filter(Boolean).map(decodeURIComponent)
    if (rest.length > 0 || !serverId || !channelId) return null
    if (!UUID.test(serverId) || !UUID.test(channelId) || (messageId !== undefined && !UUID.test(messageId))) return null
    return messageId ? { serverId, channelId, messageId } : { serverId, channelId }
}
