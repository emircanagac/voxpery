import type { UiMessage } from './components/chatMessageLayout'
import { t } from './i18n'

const NOBODY: ReadonlySet<string> = new Set()

/**
 * Whose messages stand folded: people the user blocked, in servers and groups. In a conversation
 * of two there would be nothing else left to see.
 */
export function foldedAuthors(blocked: ReadonlySet<string>, conversation: { isDm: boolean; isGroupDm: boolean }): ReadonlySet<string> {
  return conversation.isDm && !conversation.isGroupDm ? NOBODY : blocked
}

export interface FoldedRow {
  /** On the first message of the row of messages: how many the line stands for. */
  count: number | null
  /** The user chose to read them. */
  shown: boolean
}

/**
 * The messages of blocked people, those that follow each other taken together as one line.
 * `startsAt` tells where a divider (a new day, new messages) begins a new line.
 */
export function foldedRows(
  messages: readonly UiMessage[],
  authors: ReadonlySet<string>,
  shownIds: ReadonlySet<string>,
  startsAt: (index: number) => boolean,
): ReadonlyMap<string, FoldedRow> {
  const rows = new Map<string, FoldedRow>()
  if (authors.size === 0) return rows
  const isFolded = (index: number) => authors.has(messages[index]?.author?.user_id ?? '')
  for (let start = 0; start < messages.length; start += 1) {
    if (!isFolded(start)) continue
    let end = start + 1
    while (end < messages.length && isFolded(end) && !startsAt(end)) end += 1
    const line = messages.slice(start, end)
    const shown = line.some((message) => shownIds.has(message.id))
    line.forEach((message, index) => rows.set(message.id, { count: index === 0 ? line.length : null, shown }))
    start = end - 1
  }
  return rows
}

export function blockedMessageText(count = 1): string {
  return count === 1 ? t('Message from someone you blocked') : t('{{count}} messages from people you blocked', { count })
}
