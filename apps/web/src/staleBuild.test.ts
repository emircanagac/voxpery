import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installStaleBuildRecovery,
  isChunkLoadError,
  loadPageModule,
  recoverFromStaleBuild,
  resetStaleBuildRecoveryForTests,
} from './staleBuild'
import StaleBuildPage from './components/StaleBuildPage'
import { useAppStore } from './stores/app'
import { useToastStore } from './stores/toast'

const missingChunk = new TypeError('Failed to fetch dynamically imported module: https://voxpery.test/assets/InvitePage-abc123.js')
const originalLocation = window.location
let reload: ReturnType<typeof vi.fn>

describe('stale build recovery', () => {
  beforeEach(() => {
    reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } })
    sessionStorage.clear()
    resetStaleBuildRecoveryForTests()
    useAppStore.setState({ joinedVoiceChannelId: null })
    for (const toast of useToastStore.getState().toasts) useToastStore.getState().dismissToast(toast.id)
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
    vi.useRealTimers()
  })

  it('recognizes the missing-chunk errors of Chromium, Firefox, Safari and Vite', () => {
    expect(isChunkLoadError(missingChunk)).toBe(true)
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module: https://voxpery.test/assets/a.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/InvitePage-abc123.css'))).toBe(true)
    expect(isChunkLoadError(new Error('Network request failed'))).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
  })

  it('reloads once outside a call, and lets the error through when the reload did not help', () => {
    vi.useFakeTimers()
    expect(recoverFromStaleBuild(missingChunk)).toBe('reloading')
    expect(recoverFromStaleBuild(missingChunk)).toBe('reloading')
    expect(reload).toHaveBeenCalledOnce()

    // The page after the reload: the chunk still fails, so it is not a new build.
    resetStaleBuildRecoveryForTests()
    vi.advanceTimersByTime(5_000)
    expect(recoverFromStaleBuild(missingChunk)).toBeNull()
    expect(reload).toHaveBeenCalledOnce()

    // Much later (a newer deploy) it reloads again.
    vi.advanceTimersByTime(60_000)
    expect(recoverFromStaleBuild(missingChunk)).toBe('reloading')
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('does not reload during a call; it says a new version is ready, with a Reload button', () => {
    useAppStore.setState({ joinedVoiceChannelId: 'voice-1' })
    expect(recoverFromStaleBuild(missingChunk)).toBe('notified')
    expect(recoverFromStaleBuild(missingChunk)).toBe('notified')
    expect(reload).not.toHaveBeenCalled()

    const toasts = useToastStore.getState().toasts
    expect(toasts).toHaveLength(1)
    expect(toasts[0]).toMatchObject({ level: 'info', title: 'A new version of Voxpery is ready' })
    toasts[0].action?.onSelect()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('does not reload over a navigation that cancelled the chunk, only once the page turns out to stay', async () => {
    installStaleBuildRecovery()
    vi.useFakeTimers()
    window.dispatchEvent(new Event('beforeunload'))
    void loadPageModule(() => Promise.reject(missingChunk))
    expect(recoverFromStaleBuild(missingChunk)).toBe('leaving')
    await vi.advanceTimersByTimeAsync(9_000)
    expect(reload).not.toHaveBeenCalled()

    // Nothing was left (for example a download): the missing page is handled as usual.
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('handles a chunk that was cancelled on the way out when the page comes back from the back/forward cache', async () => {
    installStaleBuildRecovery()
    window.dispatchEvent(new Event('beforeunload'))
    expect(recoverFromStaleBuild(missingChunk)).toBe('leaving')
    expect(reload).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('pageshow'))
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())

    // A later failure, with no navigation going on, is a stale build again.
    resetStaleBuildRecoveryForTests()
    sessionStorage.clear()
    expect(recoverFromStaleBuild(missingChunk)).toBe('reloading')
  })

  it('ignores other errors', () => {
    expect(recoverFromStaleBuild(new Error('boom'))).toBeNull()
    expect(reload).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('keeps a lazy page loading while it reloads, shows the notice in a call, and rethrows other errors', async () => {
    const pending = loadPageModule(() => Promise.reject(missingChunk))
    const settled = await Promise.race([pending.then(() => 'settled', () => 'settled'), new Promise((resolve) => setTimeout(() => resolve('pending'), 20))])
    expect(settled).toBe('pending')

    resetStaleBuildRecoveryForTests()
    sessionStorage.clear()
    useAppStore.setState({ joinedVoiceChannelId: 'voice-1' })
    await expect(loadPageModule(() => Promise.reject(missingChunk))).resolves.toEqual({ default: StaleBuildPage })

    const failure = new Error('render bug')
    await expect(loadPageModule(() => Promise.reject(failure))).rejects.toBe(failure)
  })
})
