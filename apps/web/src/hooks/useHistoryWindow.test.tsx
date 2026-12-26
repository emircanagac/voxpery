import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useHistoryWindow } from './useHistoryWindow'

type Row = { id: string; created_at: string; clientId?: string; clientStatus?: 'sending' | 'failed' }
const row = (index: number): Row => ({ id: `m${index}`, created_at: new Date(index * 1000).toISOString() })
const failed: Row = { id: 'local-x', created_at: new Date(9_000_000).toISOString(), clientId: 'x', clientStatus: 'failed' }

/** A conversation of `count` messages, read in pages of four; the newest four and a failed one are loaded. */
function conversation(count: number) {
  const stored = Array.from({ length: count }, (_, index) => row(index))
  let kept: Row[] = [...stored.slice(-4), failed]
  const requestRef = { current: 0 }
  const fetchAfter = vi.fn(async (_channel: string, id: string, limit: number) => {
    const start = stored.findIndex((message) => message.id === id) + 1
    return stored.slice(start, start + limit)
  })
  const hook = renderHook(() => useHistoryWindow<Row>({
    channelId: 'c1',
    activeChannelIdRef: { current: 'c1' },
    requestRef,
    pageSize: 4,
    read: () => kept,
    store: (_channel, messages) => { kept = messages },
    show: vi.fn(),
    fetchAround: async (_channel, id, limit) => {
      const index = stored.findIndex((message) => message.id === id)
      return stored.slice(Math.max(0, index - limit / 2), index + limit / 2)
    },
    fetchAfter,
    fetchLatest: async () => stored.slice(-4),
    onLoadError: vi.fn(),
  }))
  const shown = () => hook.result.current.shown(kept).map((message) => message.id)
  return { hook, shown, stored, fetchAfter, kept: () => kept }
}

const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => `m${from + index}`)

describe('useHistoryWindow', () => {
  it('loads on from a jump until the latest message and then shows the unsent one again', async () => {
    const { hook, shown, kept } = conversation(20)
    await act(async () => { await hook.result.current.jump('c1', 'm8') })
    expect(shown()).toEqual(ids(4, 12))
    expect(kept()).toContain(failed)

    await act(async () => { await hook.result.current.loadNewer() })
    expect(shown()).toEqual(ids(4, 16))
    await act(async () => { await hook.result.current.loadNewer() })
    expect(hook.result.current.historical).toBe(true)
    await act(async () => { await hook.result.current.loadNewer() })
    expect(hook.result.current.historical).toBe(false)
    expect(shown()).toEqual([...ids(4, 20), 'local-x'])
  })

  it('stays live when the page around the message reaches the latest one', async () => {
    const { hook, shown } = conversation(20)
    await act(async () => { await hook.result.current.jump('c1', 'm17') })
    expect(hook.result.current.historical).toBe(false)
    expect(shown()).toEqual([...ids(13, 20), 'local-x'])
  })

  it('does not miss a message that arrives with the last page', async () => {
    const { hook, shown, stored, fetchAfter } = conversation(14)
    await act(async () => { await hook.result.current.jump('c1', 'm8') })
    fetchAfter.mockImplementationOnce(async () => {
      const page = stored.slice(12)
      stored.push(row(14))
      hook.result.current.noteArrival(true)
      return page
    })
    await act(async () => { await hook.result.current.loadNewer() })
    expect(hook.result.current.historical).toBe(false)
    expect(shown()).toEqual([...ids(4, 15), 'local-x'])
  })

  it('goes on from the message before when the last shown one is deleted, and returns to the latest', async () => {
    const { hook, shown, fetchAfter } = conversation(20)
    await act(async () => { await hook.result.current.jump('c1', 'm8') })
    act(() => hook.result.current.noteDeleted('c1', 'm11'))
    expect(shown()).toEqual(ids(4, 11))
    await act(async () => { await hook.result.current.loadNewer() })
    expect(fetchAfter).toHaveBeenCalledWith('c1', 'm10', 4)
    await act(async () => { await hook.result.current.returnToLatest() })
    expect(shown()).toEqual([...ids(16, 20), 'local-x'])
  })
})
