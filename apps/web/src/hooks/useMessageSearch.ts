import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { MessageWithAuthor } from '../api'
import { t } from '../i18n'

/** Long enough that a sentence being typed is one search, not one per letter or word. */
const TYPING_PAUSE_MS = 600
// The server takes 30 searches a minute. The first few of a minute go out at once; after that they
// keep this distance, which stays below the limit however slowly someone types.
const RATE_WINDOW_MS = 60_000
const UNSPACED_SEARCHES = 8
const SPACED_SEARCH_MS = 3_000

let recentSearches: number[] = []

/** How long to wait before the next search may go out. */
export function searchDelay(now: number, recent: readonly number[]): number {
  const inWindow = recent.filter((at) => now - at < RATE_WINDOW_MS)
  if (inWindow.length < UNSPACED_SEARCHES) return TYPING_PAUSE_MS
  return Math.max(TYPING_PAUSE_MS, inWindow[inWindow.length - 1] + SPACED_SEARCH_MS - now)
}

export interface MessageSearch {
  /** `null` while there is nothing to show: no query, a search under way or a failed one. */
  results: MessageWithAuthor[] | null
  error: string | null
  retry: () => void
  setResults: Dispatch<SetStateAction<MessageWithAuthor[] | null>>
}

/** Searches the messages of one conversation while the user types. */
export function useMessageSearch(
  channelId: string | null,
  query: string,
  search: (channelId: string, query: string) => Promise<MessageWithAuthor[]>,
): MessageSearch {
  const [results, setResults] = useState<MessageWithAuthor[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const searchRef = useRef(search)
  useEffect(() => { searchRef.current = search })
  const term = query.trim()

  useEffect(() => {
    setResults(null)
    setError(null)
    if (!channelId || !term) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      const now = Date.now()
      recentSearches = [...recentSearches.filter((at) => now - at < RATE_WINDOW_MS), now]
      searchRef.current(channelId, term)
        .then((rows) => { if (!cancelled) setResults(rows) })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error && err.message ? err.message : t('Could not search messages.'))
        })
    }, searchDelay(Date.now(), recentSearches))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [attempt, channelId, term])

  const retry = useCallback(() => setAttempt((current) => current + 1), [])
  return { results, error, retry, setResults }
}
