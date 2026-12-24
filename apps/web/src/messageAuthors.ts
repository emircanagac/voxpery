import type { Message } from './types'

/** Public profile fields carried by `UserUpdated` events. */
export type AuthorProfileUpdate = {
  id: string
  username?: string
  avatar_url?: string | null
}

type AuthoredMessage = Pick<Message, 'author' | 'reply_to'>

/** The message with the answered person's current name in its reply line. */
function withReplyAuthorName<T extends AuthoredMessage>(message: T, userId: string, username: string | undefined): T {
  const reply = message.reply_to
  if (!username || reply?.author?.user_id !== userId || reply.author.username === username) return message
  return { ...message, reply_to: { ...reply, author: { ...reply.author, username } } }
}

/**
 * Applies a user's new name and avatar to the author of their messages, and their name to the
 * replies to them. Returns the same array when nothing changes, so unchanged conversations do
 * not re-render. Attachments and other message content are left untouched.
 */
export function withUpdatedAuthor<T extends AuthoredMessage>(messages: T[], profile: AuthorProfileUpdate): T[] {
  let changed = false
  const next = messages.map((original) => {
    const message = withReplyAuthorName(original, profile.id, profile.username)
    if (message !== original) changed = true
    if (message.author?.user_id !== profile.id) return message
    const username = profile.username ?? message.author.username
    // A removed photo arrives as null; messages store a missing avatar as undefined.
    const avatarUrl = profile.avatar_url ?? undefined
    if (message.author.username === username && message.author.avatar_url === avatarUrl) return message
    changed = true
    return { ...message, author: { ...message.author, username, avatar_url: avatarUrl } }
  })
  return changed ? next : messages
}

/** Gives messages the current role color of their authors. Authors who left keep the last one. */
export function withRoleColors<T extends AuthoredMessage>(
  messages: T[],
  members: ReadonlyArray<{ user_id: string; role_color?: string | null }>,
): T[] {
  const colors = new Map(members.map((member) => [member.user_id, member.role_color ?? null]))
  let changed = false
  const next = messages.map((message) => {
    const color = message.author?.user_id ? colors.get(message.author.user_id) : undefined
    if (color === undefined || color === (message.author.role_color ?? null)) return message
    changed = true
    return { ...message, author: { ...message.author, role_color: color } }
  })
  return changed ? next : messages
}

/** Profile changes received in this tab, oldest first, numbered in arrival order. */
const receivedProfileUpdates = new Map<string, { order: number; profile: AuthorProfileUpdate }>()
let profileUpdateCount = 0
const MAX_REMEMBERED_PROFILE_UPDATES = 500

/**
 * Remembers a `UserUpdated` profile, so a message page that was requested before it and
 * arrives after it gets the new name and avatar as well (see `withCurrentAuthors`).
 */
export function rememberProfileUpdate(profile: AuthorProfileUpdate): void {
  profileUpdateCount += 1
  receivedProfileUpdates.delete(profile.id)
  receivedProfileUpdates.set(profile.id, { order: profileUpdateCount, profile })
  if (receivedProfileUpdates.size > MAX_REMEMBERED_PROFILE_UPDATES) {
    const oldest = receivedProfileUpdates.keys().next().value
    if (oldest !== undefined) receivedProfileUpdates.delete(oldest)
  }
}

/**
 * Loads a page of messages and applies the profile changes that arrived while it was on the
 * way. The server may have read the page before the change, and the page must not bring the
 * old name or avatar back over the one the event already showed.
 */
export async function withCurrentAuthors<T extends AuthoredMessage>(load: () => Promise<T[]>): Promise<T[]> {
  const requestedAfter = profileUpdateCount
  let messages = await load()
  receivedProfileUpdates.forEach(({ order, profile }) => {
    if (order > requestedAfter) messages = withUpdatedAuthor(messages, profile)
  })
  return messages
}

/**
 * Gives cached older messages the author details from a freshly loaded page, so history kept
 * from before a profile change does not show the old name or avatar next to new messages.
 */
export function withAuthorsFrom<T extends AuthoredMessage>(messages: T[], fresh: AuthoredMessage[]): T[] {
  const authors = new Map<string, Message['author']>()
  fresh.forEach((message) => {
    if (message.author?.user_id) authors.set(message.author.user_id, message.author)
  })
  if (authors.size === 0) return messages
  let changed = false
  const next = messages.map((original) => {
    const answeredId = original.reply_to?.author?.user_id
    const message = answeredId ? withReplyAuthorName(original, answeredId, authors.get(answeredId)?.username) : original
    if (message !== original) changed = true
    const author = message.author?.user_id ? authors.get(message.author.user_id) : undefined
    if (!author || (author.username === message.author.username
      && author.avatar_url === message.author.avatar_url
      && author.role_color === message.author.role_color)) return message
    changed = true
    return { ...message, author: { ...message.author, ...author } }
  })
  return changed ? next : messages
}
