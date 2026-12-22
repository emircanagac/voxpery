import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { statusMessageDurationSecs, statusMessageText, useStatusMessageText } from './statusMessage'

const now = new Date(2026, 11, 22, 21, 0, 0)
const at = (ms: number) => new Date(now.getTime() + ms).toISOString()

describe('status message', () => {
  afterEach(() => { vi.useRealTimers() })

  it('shows a message until it ends', () => {
    expect(statusMessageText(null)).toBeNull()
    expect(statusMessageText({ text: 'Away', expires_at: null })).toBe('Away')
    expect(statusMessageText({ text: 'Away', expires_at: at(1000) }, now.getTime())).toBe('Away')
    expect(statusMessageText({ text: 'Away', expires_at: at(0) }, now.getTime())).toBeNull()
  })

  it('disappears on its own when it ends', () => {
    vi.useFakeTimers({ now })
    const { result } = renderHook(() => useStatusMessageText({ text: 'Away', expires_at: at(60_000) }))
    expect(result.current).toBe('Away')
    act(() => { vi.advanceTimersByTime(59_000) })
    expect(result.current).toBe('Away')
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(result.current).toBeNull()
  })

  it('turns the chosen duration into seconds', () => {
    const current = { text: 'Away', expires_at: at(600_000) }
    expect(statusMessageDurationSecs('30m', null, now)).toBe(1800)
    expect(statusMessageDurationSecs('4h', null, now)).toBe(14_400)
    expect(statusMessageDurationSecs('today', null, now)).toBe(3 * 60 * 60)
    expect(statusMessageDurationSecs('today', null, new Date(2026, 11, 22, 23, 59, 50))).toBe(60)
    expect(statusMessageDurationSecs('keep', current, now)).toBe(600)
    expect(statusMessageDurationSecs('none', current, now)).toBeUndefined()
  })
})
