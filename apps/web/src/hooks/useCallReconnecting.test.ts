import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../stores/app'
import { useIsSpeaking } from '../stores/voiceSpeaking'
import { SIGNAL_GRACE_MS, useCallReconnecting } from './useCallReconnecting'

describe('useCallReconnecting', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useAppStore.getState().setVoiceSpeaking(['someone'], true)
  })
  afterEach(() => {
    vi.useRealTimers()
    useAppStore.getState().setVoiceSpeaking([], false)
  })

  const render = () => renderHook(({ state }) => ({
    reconnecting: useCallReconnecting(state),
    speaking: [useIsSpeaking('me', true), useIsSpeaking('someone', false)],
  }), { initialProps: { state: 'connected' } })

  it('shows nobody speaking while the media connection is away', () => {
    const { result, rerender, unmount } = render()
    expect(result.current).toEqual({ reconnecting: null, speaking: [true, true] })
    rerender({ state: 'reconnecting' })
    expect(result.current).toEqual({ reconnecting: 'media', speaking: [false, false] })
    // The next attempt begins; the sound is still away.
    rerender({ state: 'signalReconnecting' })
    expect(result.current).toEqual({ reconnecting: 'media', speaking: [false, false] })
    rerender({ state: 'connected' })
    expect(result.current).toEqual({ reconnecting: null, speaking: [true, true] })
    rerender({ state: 'reconnecting' })
    unmount()
    expect(useAppStore.getState().voiceMediaLost).toBe(false)
  })

  it('speaks of a lost signal connection only when it does not come back at once', () => {
    const { result, rerender } = render()
    rerender({ state: 'signalReconnecting' })
    act(() => vi.advanceTimersByTime(SIGNAL_GRACE_MS - 1))
    expect(result.current.reconnecting).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    // The sound may still get through, so the speaking lights stay.
    expect(result.current).toEqual({ reconnecting: 'signal', speaking: [true, true] })
    rerender({ state: 'connected' })
    expect(result.current.reconnecting).toBeNull()
    rerender({ state: 'signalReconnecting' })
    expect(result.current.reconnecting).toBeNull()
  })
})
