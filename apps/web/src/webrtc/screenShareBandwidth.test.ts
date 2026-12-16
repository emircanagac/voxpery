import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isFullLayerLagging, readShareBandwidth, remeasureShareBandwidth, watchShareBandwidth } from './screenShareBandwidth'

const MBIT = 1_000_000

/** A sender with a 360p and a full layer whose statistics move on with the fake clock. */
function createShare({ fullFps = 0, sourceFps = 60 } = {}) {
  const state = {
    estimate: 1.5 * MBIT as number | undefined,
    fullFps,
    sourceFps,
    encodings: [
      { rid: 'q', active: true, maxBitrate: MBIT },
      { rid: 'h', active: true, maxBitrate: 8 * MBIT },
    ] as RTCRtpEncodingParameters[],
    /** The layers after every `setParameters` call. */
    changes: [] as Array<{ small: number | undefined; full: boolean | undefined }>,
  }
  const frames = { source: 0, full: 0, at: Date.now() }
  const sender = {
    getParameters: () => ({ encodings: state.encodings.map((encoding) => ({ ...encoding })) }),
    setParameters: vi.fn(async (params: RTCRtpSendParameters) => {
      state.encodings = params.encodings.map((encoding) => ({ ...encoding }))
      state.changes.push({ small: state.encodings[0].maxBitrate, full: state.encodings[1].active })
    }),
    getStats: vi.fn(async () => {
      const seconds = (Date.now() - frames.at) / 1000
      frames.at = Date.now()
      frames.source += seconds * state.sourceFps
      frames.full += seconds * state.fullFps
      return new Map([
        ['source', { type: 'media-source', kind: 'video', frames: frames.source }],
        ['small', { type: 'outbound-rtp', kind: 'video', rid: 'q', framesEncoded: frames.source }],
        ['full', { type: 'outbound-rtp', kind: 'video', rid: 'h', framesEncoded: frames.full }],
        ['pair', { type: 'candidate-pair', nominated: true, availableOutgoingBitrate: state.estimate }],
      ])
    }),
  }
  return { state, sender: sender as unknown as RTCRtpSender, getStats: sender.getStats }
}

const PAUSE = { small: 300_000, full: false }
const RESUME = { small: MBIT, full: true }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('screen share bandwidth', () => {
  it('reads the full layer, the capture and the estimate from the sender statistics', () => {
    expect(readShareBandwidth([
      { type: 'media-source', kind: 'video', frames: 120 },
      { type: 'outbound-rtp', kind: 'video', rid: 'q', framesEncoded: 60 },
      { type: 'outbound-rtp', kind: 'video', rid: 'h', framesEncoded: 90, qualityLimitationReason: 'bandwidth' },
      { type: 'candidate-pair', nominated: false, availableOutgoingBitrate: 9 },
      { type: 'candidate-pair', nominated: true, availableOutgoingBitrate: 2 * MBIT },
    ] as unknown as RTCStats[], 'h')).toEqual({ sourceFrames: 120, fullFrames: 90, estimate: 2 * MBIT, cpuLimited: false })
  })

  it('calls the full layer lagging only when the estimate holds it back', () => {
    const before = { sourceFrames: 0, fullFrames: 0, estimate: 2 * MBIT, cpuLimited: false }
    const now = { sourceFrames: 120, fullFrames: 40, estimate: 2 * MBIT, cpuLimited: false }
    expect(isFullLayerLagging(before, now, 9 * MBIT)).toBe(true)
    expect(isFullLayerLagging(before, { ...now, fullFrames: 110 }, 9 * MBIT)).toBe(false)
    expect(isFullLayerLagging(before, { ...now, estimate: 6 * MBIT }, 9 * MBIT)).toBe(false)
    expect(isFullLayerLagging(before, { ...now, cpuLimited: true }, 9 * MBIT)).toBe(false)
    expect(isFullLayerLagging(before, { ...now, estimate: null }, 9 * MBIT)).toBe(false)
    // A still screen: a few captured frames say nothing unless none of them goes out in full.
    expect(isFullLayerLagging(before, { ...now, sourceFrames: 3, fullFrames: 2 }, 9 * MBIT)).toBe(false)
    expect(isFullLayerLagging(before, { ...now, sourceFrames: 3, fullFrames: 0 }, 9 * MBIT)).toBe(true)
    expect(isFullLayerLagging(before, { ...now, sourceFrames: 0, fullFrames: 0 }, 9 * MBIT)).toBe(false)
  })

  it('holds a lagging share back for a second and gives the layers back', async () => {
    const { state, sender } = createShare()
    let sharing = true
    const watching = watchShareBandwidth(() => sender, () => sharing)
    await vi.advanceTimersByTimeAsync(6_500)
    expect(state.changes).toEqual([PAUSE])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(state.changes).toEqual([PAUSE, RESUME])

    state.estimate = 8 * MBIT
    state.fullFps = 60
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state.changes).toHaveLength(2)
    sharing = false
    await vi.advanceTimersByTimeAsync(2_000)
    await watching
  })

  it('tries less and less often on a line that stays slow', async () => {
    const { state, sender } = createShare({ fullFps: 18 })
    let sharing = true
    const watching = watchShareBandwidth(() => sender, () => sharing)
    await vi.advanceTimersByTimeAsync(60_000)
    const firstMinute = state.changes.length / 2
    await vi.advanceTimersByTimeAsync(9 * 60_000)
    expect(firstMinute).toBeLessThanOrEqual(4)
    expect(state.changes.length / 2 - firstMinute).toBeLessThanOrEqual(5)
    sharing = false
    await vi.advanceTimersByTimeAsync(5_000)
    await watching
    expect(state.encodings).toMatchObject([{ active: true, maxBitrate: MBIT }, { active: true, maxBitrate: 8 * MBIT }])
  })

  it('leaves the layers alone while nobody watches the full picture', async () => {
    const { state, sender, getStats } = createShare()
    state.encodings[1].active = false
    let sharing = true
    const watching = watchShareBandwidth(() => sender, () => sharing)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(state.changes).toEqual([])
    expect(getStats).not.toHaveBeenCalled()
    sharing = false
    await vi.advanceTimersByTimeAsync(2_000)
    await watching
  })

  it('keeps what changed during the pause: a new quality and viewers who left', async () => {
    const { state, sender } = createShare()
    const pause = remeasureShareBandwidth(sender)
    await vi.advanceTimersByTimeAsync(500)
    state.encodings[0] = { ...state.encodings[0], maxBitrate: 400_000, active: false }
    await vi.advanceTimersByTimeAsync(1_000)
    await pause
    expect(state.encodings).toMatchObject([{ active: false, maxBitrate: 400_000 }, { active: false }])
  })

  it('stops asking a browser that does not report the estimate', async () => {
    const { state, sender, getStats } = createShare()
    state.estimate = undefined
    const watching = watchShareBandwidth(() => sender, () => true)
    await vi.advanceTimersByTimeAsync(60_000)
    await watching
    expect(getStats).toHaveBeenCalledTimes(5)
    expect(state.changes).toEqual([])
  })
})
