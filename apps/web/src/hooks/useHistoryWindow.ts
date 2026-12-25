import { useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import { pageEdgesAround, shownHistory, withNewerMessages } from '../historyWindow'
import { mergeRemoteWithRetryableLocals } from '../messageResilience'

type WindowMessage = { id: string; created_at: string; clientId?: string; clientStatus?: 'sending' | 'failed' }

interface HistoryWindowOptions<T extends WindowMessage> {
  channelId: string | null
  /** The open conversation now: an answer that comes after leaving it is dropped. */
  activeChannelIdRef: RefObject<string | null>
  /** Every load that replaces the messages counts it up; an answer to an earlier load is dropped. */
  requestRef: RefObject<number>
  pageSize: number
  /** The messages kept for a conversation, and keeping others in their place. */
  read: (channelId: string) => T[]
  store: (channelId: string, messages: T[]) => void
  /** Shows the stored messages; `hasMoreOlder` is left out when the older end did not change. */
  show: (channelId: string, messages: T[], hasMoreOlder?: boolean) => void
  fetchAround: (channelId: string, messageId: string, limit: number) => Promise<T[]>
  fetchAfter: (channelId: string, messageId: string, limit: number) => Promise<T[]>
  fetchLatest: (channelId: string) => Promise<T[]>
  onLoadError: (which: 'latest' | 'newer') => void
}

/**
 * An older part of a conversation, opened by a jump to a message far back. The messages after it
 * load as the reader scrolls down, until they reach the latest one and the conversation is live
 * again. Messages that arrive meanwhile are only counted.
 */
export function useHistoryWindow<T extends WindowMessage>(options: HistoryWindowOptions<T>) {
  const optionsRef = useRef(options)
  optionsRef.current = options
  const { channelId } = options
  const [end, setEnd] = useState<{ channelId: string; newestId: string } | null>(null)
  const endRef = useRef<{ channelId: string; newestId: string } | null>(null)
  const [newCount, setNewCount] = useState(0)
  const [loadingNewer, setLoadingNewer] = useState(false)
  const [returning, setReturning] = useState(false)
  const loadingRef = useRef(false)
  const returningRef = useRef(false)
  const arrivalsRef = useRef(0)

  const moveEnd = useCallback((next: { channelId: string; newestId: string } | null) => {
    endRef.current = next
    setEnd(next)
  }, [])

  const isHistorical = useCallback((id: string | null | undefined) => !!id && endRef.current?.channelId === id, [])

  const noteArrival = useCallback((fromOther: boolean) => {
    arrivalsRef.current += 1
    if (fromOther) setNewCount((count) => count + 1)
  }, [])

  /** Call before the message is taken out of the list: the page then ends at the one before it. */
  const noteDeleted = useCallback((id: string, messageId: string) => {
    if (endRef.current?.channelId !== id || endRef.current.newestId !== messageId) return
    const messages = optionsRef.current.read(id)
    const previous = messages[messages.findIndex((message) => message.id === messageId) - 1]
    if (previous) moveEnd({ channelId: id, newestId: previous.id })
  }, [moveEnd])

  /** Opens the part around a message. Resolves to false when a newer load took over; rejects when the message is gone. */
  const jump = useCallback(async (id: string, messageId: string) => {
    const { activeChannelIdRef, requestRef, pageSize, fetchAround, read, store, show } = optionsRef.current
    const requestId = ++requestRef.current
    const limit = pageSize * 2
    const isCurrent = () => requestId === requestRef.current && activeChannelIdRef.current === id
    let rows: T[]
    try {
      rows = await fetchAround(id, messageId, limit)
    } catch (error) {
      if (!isCurrent()) return false
      throw error
    }
    if (!isCurrent()) return false
    if (!rows.some((message) => message.id === messageId)) throw new Error('Message not found in this channel')
    const { hasOlder, hasNewer } = pageEdgesAround(rows, messageId, limit)
    const newestId = rows[rows.length - 1].id
    setNewCount(0)
    moveEnd(hasNewer ? { channelId: id, newestId } : null)
    const unsent = read(id).filter((message) => message.clientStatus)
    const next = withNewerMessages([...rows, ...unsent], newestId, [], !hasNewer)
    store(id, next)
    show(id, next, hasOlder)
    return true
  }, [moveEnd])

  const loadNewer = useCallback(async () => {
    const start = endRef.current
    if (!start || start.channelId !== channelId || loadingRef.current || returningRef.current) return
    const { activeChannelIdRef, requestRef, pageSize, fetchAfter, onLoadError } = optionsRef.current
    const requestId = requestRef.current
    const id = start.channelId
    loadingRef.current = true
    setLoadingNewer(true)
    try {
      for (;;) {
        const arrivals = arrivalsRef.current
        const cursor = endRef.current?.newestId
        if (!cursor) return
        const rows = await fetchAfter(id, cursor, pageSize)
        if (requestId !== requestRef.current || activeChannelIdRef.current !== id || !endRef.current) return
        const complete = rows.length < pageSize && arrivals === arrivalsRef.current
        const { read, store, show } = optionsRef.current
        const next = withNewerMessages(read(id), endRef.current.newestId, rows, complete)
        const newestId = rows.at(-1)?.id ?? endRef.current.newestId
        moveEnd(complete ? null : { channelId: id, newestId })
        store(id, next)
        show(id, next)
        // A message that came while the last page was on its way is not in it: ask once more.
        if (complete || rows.length === pageSize) return
      }
    } catch {
      if (requestId === requestRef.current && activeChannelIdRef.current === id) onLoadError('newer')
    } finally {
      loadingRef.current = false
      setLoadingNewer(false)
    }
  }, [channelId, moveEnd])

  const returnToLatest = useCallback(async () => {
    if (!channelId || returningRef.current) return false
    const { activeChannelIdRef, requestRef, pageSize, fetchLatest, read, store, show, onLoadError } = optionsRef.current
    const requestId = ++requestRef.current
    returningRef.current = true
    setReturning(true)
    try {
      const rows = await fetchLatest(channelId)
      if (requestId !== requestRef.current || activeChannelIdRef.current !== channelId) return false
      moveEnd(null)
      const next = mergeRemoteWithRetryableLocals(rows, read(channelId))
      store(channelId, next)
      show(channelId, next, rows.length >= pageSize)
      return true
    } catch {
      if (requestId === requestRef.current && activeChannelIdRef.current === channelId) onLoadError('latest')
      return false
    } finally {
      returningRef.current = false
      setReturning(false)
    }
  }, [channelId, moveEnd])

  /** Lets go of an older part: only its unsent messages stay, the latest ones are loaded anew. */
  const close = useCallback(() => {
    const id = endRef.current?.channelId
    if (!id) return
    const { read, store } = optionsRef.current
    store(id, read(id).filter((message) => message.clientStatus))
    moveEnd(null)
  }, [moveEnd])
  const historical = !!end && end.channelId === channelId
  const newestId = historical ? end.newestId : null
  const shown = useCallback((messages: T[]) => (newestId ? shownHistory(messages, newestId) : messages), [newestId])

  return useMemo(
    () => ({ historical, newCount, loadingNewer, returning, shown, isHistorical, noteArrival, noteDeleted, jump, loadNewer, returnToLatest, close }),
    [historical, isHistorical, jump, loadNewer, loadingNewer, newCount, noteArrival, noteDeleted, close, returnToLatest, returning, shown],
  )
}

/** What a conversation view needs of it. */
export type HistoryView = Pick<ReturnType<typeof useHistoryWindow>, 'historical' | 'newCount' | 'loadingNewer' | 'loadNewer' | 'returning'>
