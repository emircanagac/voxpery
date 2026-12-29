import { t } from './i18n'
import type { MessageWithAuthor } from './api'
import type { MessageReply } from './types'
import { applyMessageUpdate } from './messageUpdates'
import { answeredText, replyPreviewText } from './replyPreview'

/** Same length as the previews the server sends (`REPLY_PREVIEW_MAX_CHARS`). */
export const REPLY_PREVIEW_MAX_CHARACTERS = 120

/** The message a new one answers. `restored` marks one that came back with a failed send. */
export type ReplyTarget = MessageReply & { restored?: boolean }

type AnsweredMessage = Pick<MessageWithAuthor, 'id' | 'content' | 'attachments'> & {
  author?: { user_id?: string; username?: string }
}

/** What a reply shows of a message this client has, in the form the server sends it. */
export function replyTo(message: AnsweredMessage): MessageReply {
  const characters = Array.from(answeredText(message.content))
  return {
    id: message.id,
    author: { user_id: message.author?.user_id ?? '', username: message.author?.username ?? t('User') },
    preview: characters.length > REPLY_PREVIEW_MAX_CHARACTERS
      ? `${characters.slice(0, REPLY_PREVIEW_MAX_CHARACTERS - 1).join('').trimEnd()}…`
      : characters.join(''),
    has_attachments: (message.attachments?.length ?? 0) > 0,
    deleted: false,
  }
}

/** The reply being written after a message changed (`updated`) or was deleted: it follows the one it answers. */
export function replyAfterChange(target: ReplyTarget | null, messageId: string, updated?: AnsweredMessage): ReplyTarget | null {
  if (target?.id !== messageId) return target
  return updated ? { ...target, ...replyTo(updated), author: target.author } : null
}

/** The one line a reader sees of the answered message. */
export function replySummary(reply: MessageReply): string {
  if (reply.deleted) return t('Deleted message')
  return replyPreviewText(reply.preview) || (reply.has_attachments ? t('Attachment') : '')
}

/** Applies a `MessageUpdated` event to the message itself and to the replies that show it. */
export function withUpdatedMessage<T extends MessageWithAuthor>(
  messages: T[],
  updated: MessageWithAuthor,
  viewerId: string | undefined,
  currentUserId: string | undefined,
): T[] {
  return messages.map((message) => {
    if (message.id === updated.id) return applyMessageUpdate(message, updated, viewerId, currentUserId)
    return message.reply_to?.id === updated.id ? { ...message, reply_to: replyTo(updated) } : message
  })
}

/** Takes a deleted message out of the list; its replies then say that it was deleted. */
export function withoutMessage<T extends MessageWithAuthor>(messages: T[], messageId: string): T[] {
  return messages
    .filter((message) => message.id !== messageId)
    .map((message) => (message.reply_to?.id === messageId
      ? { ...message, reply_to: { id: null, author: null, preview: '', has_attachments: false, deleted: true } }
      : message))
}
