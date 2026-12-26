import type { DmChannel, DmLastMessage, MessageWithAuthor } from './api'
import { touchDmChannelActivity } from './friendsList'
import { blockedMessageText } from './blockedMessages'
import { getLocaleTag, t } from './i18n'
import { formatTime } from './dateFormat'
import { replyTo } from './messageReplies'
import { replyPreviewText } from './replyPreview'

/** What the list shows of a message this client has, in the form the server sends it. */
export function lastMessageOf(message: Pick<MessageWithAuthor, 'id' | 'content' | 'attachments' | 'author'>): DmLastMessage {
  const { author, preview } = replyTo(message)
  return {
    id: message.id,
    author_id: author?.user_id ?? '',
    author: author?.username ?? '',
    preview,
    attachment_type: message.attachments?.[0]?.type ?? null,
    attachment_count: message.attachments?.length ?? 0,
  }
}

function filesText({ attachment_type: type, attachment_count: count }: DmLastMessage, name: string | null, mine: boolean): string {
  if (count > 1) {
    if (mine) return t('You sent {{count}} files', { count })
    return name ? t('{{name}} sent {{count}} files', { name, count }) : t('Sent {{count}} files', { count })
  }
  switch (type?.split('/')[0]) {
    case 'image':
      if (mine) return t('You sent a picture')
      return name ? t('{{name}} sent a picture', { name }) : t('Sent a picture')
    case 'video':
      if (mine) return t('You sent a video')
      return name ? t('{{name}} sent a video', { name }) : t('Sent a video')
    case 'audio':
      if (mine) return t('You sent an audio file')
      return name ? t('{{name}} sent an audio file', { name }) : t('Sent an audio file')
    default:
      if (mine) return t('You sent a file')
      return name ? t('{{name}} sent a file', { name }) : t('Sent a file')
  }
}

/** The newest message of a conversation on one line, or null when there is none to show. */
export function lastMessageLine(
  channel: Pick<DmChannel, 'is_group' | 'last_message'>,
  myUserId: string | undefined,
  blocked?: ReadonlySet<string>,
): string | null {
  const message = channel.last_message
  if (!message) return null
  if (channel.is_group && blocked?.has(message.author_id)) return blockedMessageText()
  const mine = message.author_id === myUserId
  // In a conversation of two the other one needs no name.
  const name = channel.is_group ? message.author : null
  const text = replyPreviewText(message.preview)
  if (!text) return message.attachment_count > 0 ? filesText(message, name, mine) : null
  if (mine) return t('You: {{text}}', { text })
  return name ? `${name}: ${text}` : text
}

const WEEKDAY = new Intl.DateTimeFormat(getLocaleTag(), { weekday: 'short' })
const DAY = new Intl.DateTimeFormat(getLocaleTag(), { month: 'short', day: 'numeric' })
const OLD_DAY = new Intl.DateTimeFormat(getLocaleTag(), { month: 'short', year: 'numeric' })

/** When it was written, as short as it can be told: the time today, the weekday within a week, else the date. */
export function lastMessageTime(value: string | null, now = new Date()): string {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return ''
  if (date.toDateString() === now.toDateString()) return formatTime(date)
  const weekAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)
  if (date >= weekAgo && date < now) return WEEKDAY.format(date)
  return (date.getFullYear() === now.getFullYear() ? DAY : OLD_DAY).format(date)
}

/** A new message moves its conversation up and is the one its row shows. */
export function withNewDmMessage(channels: DmChannel[], channelId: string, message: MessageWithAuthor): DmChannel[] {
  return touchDmChannelActivity(channels, channelId, message.created_at)
    .map((channel) => channel.id === channelId ? { ...channel, last_message: lastMessageOf(message) } : channel)
}

/** An edited message changes the row that shows it. Returns the same list when none does. */
export function withEditedDmMessage(channels: DmChannel[], message: MessageWithAuthor): DmChannel[] {
  if (!channels.some((channel) => channel.last_message?.id === message.id)) return channels
  return channels.map((channel) => channel.last_message?.id === message.id ? { ...channel, last_message: lastMessageOf(message) } : channel)
}

/** Takes a deleted message out of the row that shows it; which one is the newest then, the server knows. */
export function withoutDmMessage(channels: DmChannel[], messageId: string): DmChannel[] {
  if (!channels.some((channel) => channel.last_message?.id === messageId)) return channels
  return channels.map((channel) => channel.last_message?.id === messageId ? { ...channel, last_message: null } : channel)
}
