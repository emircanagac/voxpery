import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MessageWithAuthor } from '../api'
import { searchDelay, useMessageSearch } from './useMessageSearch'

const found = [{ id: 'm1' }] as unknown as MessageWithAuthor[]

describe('useMessageSearch', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('sends one search for a sentence typed at normal speed', async () => {
    const search = vi.fn(async () => found)
    const { result, rerender } = renderHook(({ query }) => useMessageSearch('c1', query, search), { initialProps: { query: '' } })
    const sentence = 'where is the meeting tonight'
    for (let length = 1; length <= sentence.length; length++) {
      rerender({ query: sentence.slice(0, length) })
      await act(() => vi.advanceTimersByTimeAsync(250))
    }
    expect(result.current.results).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(search.mock.calls).toEqual([['c1', sentence]])
    expect(result.current.results).toBe(found)
  })

  it('reports a failed search and tries again on request', async () => {
    const search = vi.fn<() => Promise<MessageWithAuthor[]>>().mockRejectedValueOnce(new Error('Slow down')).mockResolvedValueOnce(found)
    const { result } = renderHook(() => useMessageSearch('c1', 'plan', search))
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(result.current).toMatchObject({ results: null, error: 'Slow down' })
    act(() => result.current.retry())
    expect(result.current.error).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(result.current).toMatchObject({ results: found, error: null })
  })

  it('stays below 30 searches a minute however slowly someone types', () => {
    const sent: number[] = []
    let now = 0
    while (now < 180_000) {
      now += searchDelay(now, sent)
      sent.push(now)
    }
    for (const start of sent) {
      expect(sent.filter((at) => at >= start && at < start + 60_000).length).toBeLessThan(30)
    }
  })
})
