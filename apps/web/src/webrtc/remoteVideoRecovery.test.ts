import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRemoteVideoRecovery, isPictureLowered, wantedLayer, type RemoteVideoPicture } from './remoteVideoRecovery'

const FULL = { width: 1920, height: 1080 }
const SMALL = { width: 1280, height: 720 }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function setup() {
  const picture: RemoteVideoPicture = { received: FULL, published: FULL, tile: undefined, paused: false }
  const line = { own: false, sender: false }
  const refresh = vi.fn()
  const onLoweredChange = vi.fn()
  const recovery = createRemoteVideoRecovery({
    listVideos: () => [{
      key: 'peer:screen',
      layerScales: () => [1.5, 1],
      readPicture: async () => ({ ...picture }),
      isSenderLineWeak: () => line.sender,
      refresh,
    }],
    isOwnLineWeak: () => line.own,
    onLoweredChange,
  })
  return { picture, line, refresh, onLoweredChange, recovery }
}

describe('remote video recovery', () => {
  it('knows which layer a tile gets', () => {
    expect(wantedLayer(FULL, [1.5, 1], undefined)).toEqual(FULL)
    expect(wantedLayer(FULL, [1.5, 1], { width: 1600, height: 900 })).toEqual(FULL)
    expect(wantedLayer(FULL, [1.5, 1], { width: 640, height: 360 })).toEqual(SMALL)
    expect(wantedLayer(FULL, [1.5, 1], { width: 4000, height: 2000 })).toEqual(FULL)
    expect(isPictureLowered(SMALL, FULL)).toBe(true)
    expect(isPictureLowered({ width: 1916, height: 1076 }, FULL)).toBe(false)
  })

  it('asks for the full picture again a few seconds after a drop, and leaves a full one alone', async () => {
    const { picture, refresh, recovery } = setup()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(refresh).not.toHaveBeenCalled()
    picture.received = SMALL
    await vi.advanceTimersByTimeAsync(3_500)
    expect(refresh).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    picture.received = FULL
    await vi.advanceTimersByTimeAsync(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    recovery.stop()
  })

  it('remembers the full size when LiveKit only reports the small first pictures', async () => {
    const { picture, refresh, recovery } = setup()
    picture.published = SMALL
    await vi.advanceTimersByTimeAsync(2_000)
    picture.received = SMALL
    await vi.advanceTimersByTimeAsync(6_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    recovery.stop()
  })

  it('gets rare quickly on a weak line of our own, where each try freezes the picture', async () => {
    const { picture, line, refresh, onLoweredChange, recovery } = setup()
    picture.received = SMALL
    line.own = true
    await vi.advanceTimersByTimeAsync(20_000)
    expect(refresh).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(40 * 60_000)
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(7)
    expect(onLoweredChange).toHaveBeenCalledTimes(1)
    expect(onLoweredChange).toHaveBeenLastCalledWith(new Map([['peer:screen', 'own']]))
    recovery.stop()
    expect(onLoweredChange).toHaveBeenLastCalledWith(new Map())
  })

  it('keeps trying every few seconds while only the line of the sender is weak', async () => {
    const { picture, line, refresh, onLoweredChange, recovery } = setup()
    picture.received = SMALL
    line.sender = true
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(8)
    expect(onLoweredChange).toHaveBeenLastCalledWith(new Map([['peer:screen', 'sender']]))
    recovery.stop()
  })

  it('stops, without a notice, when the sender simply sends a smaller picture', async () => {
    const { picture, refresh, onLoweredChange, recovery } = setup()
    picture.received = SMALL
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000)
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(4)
    expect(onLoweredChange).not.toHaveBeenCalled()
    recovery.stop()
  })

  it('counts a stopped video as lowered', async () => {
    const { picture, line, onLoweredChange, recovery } = setup()
    picture.received = null
    picture.paused = true
    line.own = true
    await vi.advanceTimersByTimeAsync(4_000)
    expect(onLoweredChange).toHaveBeenLastCalledWith(new Map([['peer:screen', 'own']]))
    recovery.stop()
  })
})
