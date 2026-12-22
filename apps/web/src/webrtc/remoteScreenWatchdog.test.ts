import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createRemoteScreenWatchdog,
  SCREEN_PICTURE_TIMEOUT_MS,
  SCREEN_RENEWED_PICTURE_TIMEOUT_MS,
  type RemoteScreenPicture,
} from './remoteScreenWatchdog'

describe('remote screen watchdog', () => {
  let picture: RemoteScreenPicture
  const renew = vi.fn()
  const onStalledChange = vi.fn()
  const create = () => createRemoteScreenWatchdog({ readPicture: () => picture, renew, onStalledChange })
  const stalledNow = () => [...(onStalledChange.mock.lastCall?.[0] as Set<string> | undefined ?? [])]

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    picture = 'waiting'
  })
  afterEach(() => vi.useRealTimers())

  it('renews a stuck subscription once, then reports it within 15 seconds', () => {
    create().watch('peer')
    vi.advanceTimersByTime(SCREEN_PICTURE_TIMEOUT_MS)
    expect(renew).toHaveBeenCalledOnce()
    expect(onStalledChange).not.toHaveBeenCalled()
    vi.advanceTimersByTime(SCREEN_RENEWED_PICTURE_TIMEOUT_MS)
    expect(stalledNow()).toEqual(['peer'])
    expect(SCREEN_PICTURE_TIMEOUT_MS + SCREEN_RENEWED_PICTURE_TIMEOUT_MS).toBeLessThanOrEqual(15_000)
    vi.advanceTimersByTime(60_000)
    expect(renew).toHaveBeenCalledOnce()
  })

  it('leaves a stream alone once its picture arrives', () => {
    const watchdog = create()
    watchdog.watch('peer')
    picture = 'playing'
    vi.advanceTimersByTime(60_000)
    watchdog.watch('peer')
    vi.advanceTimersByTime(60_000)
    expect(renew).not.toHaveBeenCalled()
    expect(onStalledChange).not.toHaveBeenCalled()
  })

  it('does not count the time a stream is not asked for', () => {
    create().watch('peer')
    picture = 'paused'
    vi.advanceTimersByTime(5 * SCREEN_PICTURE_TIMEOUT_MS)
    expect(renew).not.toHaveBeenCalled()
    picture = 'waiting'
    vi.advanceTimersByTime(SCREEN_PICTURE_TIMEOUT_MS)
    expect(renew).toHaveBeenCalledOnce()
  })

  it('tries again when asked and clears the message when the picture comes back', () => {
    const watchdog = create()
    watchdog.watch('peer')
    vi.advanceTimersByTime(20_000)
    expect(stalledNow()).toEqual(['peer'])
    watchdog.retry('peer')
    expect(renew).toHaveBeenCalledTimes(2)
    expect(stalledNow()).toEqual([])

    vi.advanceTimersByTime(20_000)
    expect(stalledNow()).toEqual(['peer'])
    watchdog.stop('peer')
    expect(stalledNow()).toEqual([])
  })

  it('follows each stream apart and stops them all when the call ends', () => {
    const watchdog = create()
    watchdog.watch('first')
    vi.advanceTimersByTime(4000)
    watchdog.watch('second')
    watchdog.watch('first')
    vi.advanceTimersByTime(4000)
    expect(renew.mock.calls).toEqual([['first']])
    watchdog.stopAll()
    vi.advanceTimersByTime(60_000)
    expect(renew).toHaveBeenCalledOnce()
  })
})
