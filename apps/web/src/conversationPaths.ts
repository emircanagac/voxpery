import { ownLinkPath, resolveInviteBaseUrl } from './inviteLinks'
import { ROUTES } from './routes'

/** Where a server channel, or one message in it, lives in the address bar. */
export type ConversationTarget = { serverId: string; channelId: string; messageId?: string }

// Ids are UUIDs; any short id of these characters is read, and the server decides access.
const ID = /^[A-Za-z0-9_-]{1,64}$/

/** `/servers/<server>/<channel>` or `/servers/<server>/<channel>/<message>`. */
export function conversationPath({ serverId, channelId, messageId }: ConversationTarget): string {
    const parts = [ROUTES.servers, encodeURIComponent(serverId), encodeURIComponent(channelId)]
    if (messageId) parts.push(encodeURIComponent(messageId))
    return parts.join('/')
}

/** The full link to share or bookmark a channel, or a message in it; the desktop app gives the site's address. */
export function conversationLink(target: ConversationTarget, origin = resolveInviteBaseUrl()): string {
    return `${origin}${conversationPath(target)}`
}

/**
 * Reads a server channel address. Anything else (a typo, an old bookmark) is not a conversation
 * address and the app shows the last channel.
 */
export function parseConversationPath(pathname: string): ConversationTarget | null {
    const prefix = `${ROUTES.servers}/`
    if (!pathname.startsWith(prefix)) return null
    // An escaped address is no id either way, so nothing is decoded.
    const [serverId, channelId, messageId, ...rest] = pathname.slice(prefix.length).split('/').filter(Boolean)
    if (rest.length > 0 || !serverId || !channelId) return null
    if (!ID.test(serverId) || !ID.test(channelId) || (messageId !== undefined && !ID.test(messageId))) return null
    return messageId ? { serverId, channelId, messageId } : { serverId, channelId }
}

/** Reads a link to a channel, or a message in it, of this Voxpery instance; null for any other link. */
export function parseConversationLink(url: string): ConversationTarget | null {
    const path = ownLinkPath(url)
    return path === null ? null : parseConversationPath(path)
}
