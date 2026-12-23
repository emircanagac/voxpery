import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { areFramesDropped, readShareFrames, watchShareFrameDrops } from './screenShareFrameDrops'

/** A 60 fps share whose encoder gets `encodedFps` frames until the sender's parameters change. */
function createShare() {
  const state = {
    capturedFps: 60,
    encodedFps: 60,
    limitation: 'none',
    withFrames: true,
    encodings: [
      { rid: 'q', active: true, maxBitrate: 1_000_000, maxFramerate: 30 },
      { rid: 'h', active: true, maxBitrate: 8_000_000, maxFramerate: 60 },
    ] as RTCRtpEncodingParameters[],
  }
  const frames = { captured: 0, encoded: 0, at: Date.now() }
  const setParameters = vi.fn(async (params: RTCRtpSendParameters) => {
    state.encodings = params.encodings.map((encoding) => ({ ...encoding }))
    state.encodedFps = state.capturedFps
  })
  const getStats = vi.fn(async () => {
    const seconds = (Date.now() - frames.at) / 1000
    frames.at = Date.now()
    frames.captured += seconds * state.capturedFps
    frames.encoded += seconds * state.encodedFps
    return new Map([
      ['source', { type: 'media-source', kind: 'video', frames: state.withFrames ? frames.captured : undefined }],
      ['small', { type: 'outbound-rtp', kind: 'video', rid: 'q', framesEncoded: 0 }],
      ['full', { type: 'outbound-rtp', kind: 'video', rid: 'h', framesEncoded: frames.encoded, qualityLimitationReason: state.limitation }],
    ])
  })
  const sender = {
    getParameters: () => ({ encodings: state.encodings.map((encoding) => ({ ...encoding })) }),
    setParameters,
    getStats,
  } as unknown as RTCRtpSender
  return { state, sender, setParameters, getStats }
}

let sharing = true
const watch = (sender: RTCRtpSender) => watchShareFrameDrops(() => sender, () => sharing)

beforeEach(() => { vi.useFakeTimers(); sharing = true })
afterEach(async () => {
  sharing = false
  await vi.advanceTimersByTimeAsync(1_000)
  vi.useRealTimers()
})

describe('screen share frame drops', () => {
  it('reads the captured frames and those of the full layer', () => {
    const reports = [
      { type: 'media-source', kind: 'audio' },
      { type: 'media-source', kind: 'video', frames: 90 },
      { type: 'outbound-rtp', kind: 'video', rid: 'q', framesEncoded: 40 },
      { type: 'outbound-rtp', kind: 'video', rid: 'h', framesEncoded: 80, qualityLimitationReason: 'cpu' },
    ] as unknown as RTCStats[]
    expect(readShareFrames(reports, 'h')).toEqual({ captured: 90, encoded: 80, heldBack: true })
    expect(readShareFrames(reports.slice(2), 'h')).toBeNull()
    const layerOff = { type: 'outbound-rtp', kind: 'video', rid: 'h', framesEncoded: 80, targetBitrate: 0 } as unknown as RTCStats
    expect(readShareFrames([reports[1], layerOff], 'h')?.heldBack).toBe(true)
    expect(readShareFrames([reports[1], { ...layerOff, targetBitrate: 1 } as RTCStats], 'h')?.heldBack).toBe(false)
  })

  it('ignores a still screen, and a computer or line that cannot keep up', () => {
    const before = { captured: 0, encoded: 0, heldBack: false }
    expect(areFramesDropped(before, { captured: 15, encoded: 1, heldBack: false })).toBe(true)
    expect(areFramesDropped(before, { captured: 15, encoded: 12, heldBack: false })).toBe(false)
    expect(areFramesDropped(before, { captured: 3, encoded: 0, heldBack: false })).toBe(false)
    expect(areFramesDropped(before, { captured: 15, encoded: 1, heldBack: true })).toBe(false)
  })

  it('moves the frame rate limit once per freeze and leaves a steady share alone', async () => {
    const { state, sender, setParameters } = createShare()
    void watch(sender)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(setParameters).not.toHaveBeenCalled()

    state.encodedFps = 2
    await vi.advanceTimersByTimeAsync(5_000)
    expect(setParameters).toHaveBeenCalledTimes(1)
    expect(state.encodings).toMatchObject([
      { maxBitrate: 1_000_000, maxFramerate: 30 },
      { maxBitrate: 8_000_000, maxFramerate: 59 },
    ])

    state.encodedFps = 2
    await vi.advanceTimersByTimeAsync(5_000)
    expect(setParameters).toHaveBeenCalledTimes(2)
    expect(state.encodings[1].maxFramerate).toBe(60)
  })

  it('does not ask for statistics while nobody watches the full picture', async () => {
    const { state, sender, getStats } = createShare()
    state.encodings[1].active = false
    void watch(sender)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(getStats).not.toHaveBeenCalled()
  })

  it('stops when the browser does not count the captured frames', async () => {
    const { state, sender, getStats } = createShare()
    state.withFrames = false
    await Promise.all([watch(sender), vi.advanceTimersByTimeAsync(10_000)])
    expect(getStats).toHaveBeenCalledTimes(8)
  })
})
