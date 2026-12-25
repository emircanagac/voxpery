import { mergeRemoteWithRetryableLocals } from './messageResilience'

type HistoryMessage = {
  id: string
  created_at: string
  clientId?: string
  clientStatus?: 'sending' | 'failed'
}

/** Whether the conversation goes on past a page of up to `limit` messages around `targetId`. */
export function pageEdgesAround(rows: { id: string }[], targetId: string, limit: number) {
  const before = Math.floor(limit / 2)
  const index = rows.findIndex((row) => row.id === targetId)
  return {
    hasOlder: index >= before,
    hasNewer: index >= 0 && rows.length - index >= limit - before,
  }
}

/**
 * What an older page shows: the messages up to its newest one. Messages that are not sent yet
 * wait behind it, because the ones in between are not loaded.
 */
export function shownHistory<T extends HistoryMessage>(messages: T[], newestId: string): T[] {
  const end = messages.findIndex((message) => message.id === newestId)
  return end < 0 ? messages.filter((message) => !message.clientStatus) : messages.slice(0, end + 1)
}

/** Adds the messages after the page; `complete` when they reach the latest one. */
export function withNewerMessages<T extends HistoryMessage>(messages: T[], newestId: string, rows: T[], complete: boolean): T[] {
  const shown = shownHistory(messages, newestId)
  const known = new Set(shown.map((message) => message.id))
  const stored = [...shown, ...rows.filter((row) => !known.has(row.id))]
  return complete
    ? mergeRemoteWithRetryableLocals(stored, messages)
    : [...stored, ...messages.filter((message) => message.clientStatus)]
}
