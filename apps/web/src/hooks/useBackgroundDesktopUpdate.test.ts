import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDesktopUpdateStore } from '../stores/desktopUpdate'
import { useToastStore } from '../stores/toast'
import { checkForUpdates } from '../updater'
import { useBackgroundDesktopUpdate } from './useBackgroundDesktopUpdate'

vi.mock('../secureStorage', () => ({ isTauri: () => true }))
vi.mock('../updater', () => ({ checkForUpdates: vi.fn() }))

const MINUTE = 60_000
const pass = (minutes: number) => act(() => vi.advanceTimersByTimeAsync(minutes * MINUTE))

describe('background desktop updates', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(checkForUpdates).mockReset().mockResolvedValue({ available: false })
    useDesktopUpdateStore.setState(useDesktopUpdateStore.getInitialState(), true)
    useToastStore.setState({ toasts: [] })
  })
  afterEach(() => vi.useRealTimers())

  it('checks at start and every hour, and sooner after a failed check', async () => {
    const { unmount } = renderHook(() => useBackgroundDesktopUpdate(false))
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    await pass(59)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    vi.mocked(checkForUpdates).mockResolvedValue({ available: false, error: true })
    await pass(1)
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
    await pass(5)
    expect(checkForUpdates).toHaveBeenCalledTimes(3)
    unmount()
    await pass(120)
    expect(checkForUpdates).toHaveBeenCalledTimes(3)
  })

  it('checks after the computer slept', async () => {
    renderHook(() => useBackgroundDesktopUpdate(false))
    await pass(2)
    vi.setSystemTime(Date.now() + 20 * MINUTE)
    await pass(1)
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('does not start a download in a call, and looks again when the call ends', async () => {
    vi.mocked(checkForUpdates).mockResolvedValue({ available: true, version: '1.0.1' })
    const { rerender } = renderHook(({ inCall }) => useBackgroundDesktopUpdate(inCall), { initialProps: { inCall: true } })
    const mayDownload = vi.mocked(checkForUpdates).mock.calls[0][0]!
    expect(mayDownload()).toBe(false)
    useDesktopUpdateStore.setState({ result: { available: true, version: '1.0.1' } })
    await pass(1)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)
    rerender({ inCall: false })
    expect(checkForUpdates).toHaveBeenCalledTimes(2)
    expect(mayDownload()).toBe(true)
  })

  it('says that the update is ready', () => {
    renderHook(() => useBackgroundDesktopUpdate(false))
    act(() => useDesktopUpdateStore.setState({ readyVersion: '1.0.1' }))
    expect(useToastStore.getState().toasts).toEqual([expect.objectContaining({ level: 'info', title: 'Update ready' })])
  })
})
