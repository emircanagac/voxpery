import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chooseScreenShareCodec,
  classifyScreenShareEncoder,
  detectScreenShareEncoder,
  readSoftwareH264At,
  rememberSoftwareH264,
  type ScreenShareCodecEnvironment,
} from './screenShareCodec'

const WINDOWS_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'
const MAC_WEBVIEW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const LINUX_CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
const WINDOWS_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
const DAY = 24 * 60 * 60 * 1000

function env(overrides: Partial<ScreenShareCodecEnvironment> = {}): ScreenShareCodecEnvironment {
  return { userAgent: WINDOWS_EDGE, h264Available: true, vp9Available: true, h264SoftwareAt: null, now: 100 * DAY, ...overrides }
}

function outbound(fields: Record<string, unknown>): RTCStats {
  return { id: String(Math.random()), timestamp: 0, type: 'outbound-rtp', kind: 'video', framesEncoded: 30, ...fields } as RTCStats
}

describe('screen share codec choice', () => {
  afterEach(() => {
    localStorage.clear()
    vi.useRealTimers()
  })

  it('uses H.264 on Windows and macOS', () => {
    expect(chooseScreenShareCodec(env())).toBe('h264')
    expect(chooseScreenShareCodec(env({ userAgent: MAC_WEBVIEW }))).toBe('h264')
  })

  it('keeps VP9 or VP8 where H.264 would be software', () => {
    expect(chooseScreenShareCodec(env({ userAgent: LINUX_CHROME }))).toBe('vp9')
    expect(chooseScreenShareCodec(env({ userAgent: WINDOWS_FIREFOX, vp9Available: false }))).toBe('vp8')
    expect(chooseScreenShareCodec(env({ h264Available: false }))).toBe('vp9')
  })

  it('skips H.264 for a month after this device found it to be software', () => {
    expect(chooseScreenShareCodec(env({ h264SoftwareAt: 90 * DAY }))).toBe('vp9')
    expect(chooseScreenShareCodec(env({ h264SoftwareAt: 60 * DAY }))).toBe('h264')
  })

  it('remembers a software H.264 encoder on this device', () => {
    expect(readSoftwareH264At()).toBeNull()
    rememberSoftwareH264(1234)
    expect(readSoftwareH264At()).toBe(1234)
  })
})

describe('screen share encoder check', () => {
  it('reads the power efficiency the browser reports', () => {
    expect(classifyScreenShareEncoder([
      outbound({ rid: 'q', powerEfficientEncoder: true }),
      outbound({ rid: 'f', powerEfficientEncoder: true }),
    ])).toBe('hardware')
    // Simulcast counts as hardware only when every layer is.
    expect(classifyScreenShareEncoder([
      outbound({ rid: 'q', powerEfficientEncoder: false }),
      outbound({ rid: 'f', powerEfficientEncoder: true }),
    ])).toBe('software')
  })

  it('falls back to the encoder name and ignores streams that encoded nothing yet', () => {
    expect(classifyScreenShareEncoder([outbound({ encoderImplementation: 'OpenH264' })])).toBe('software')
    expect(classifyScreenShareEncoder([
      outbound({ encoderImplementation: 'SimulcastEncoderAdapter (MediaFoundationVideoEncodeAccelerator, MediaFoundationVideoEncodeAccelerator)' }),
    ])).toBe('hardware')
    expect(classifyScreenShareEncoder([outbound({ framesEncoded: 0, powerEfficientEncoder: false })])).toBe('unknown')
    expect(classifyScreenShareEncoder([outbound({ kind: 'audio', powerEfficientEncoder: false })])).toBe('unknown')
    expect(classifyScreenShareEncoder([outbound({})])).toBe('unknown')
  })

  it('asks again until the encoder is known, and stops for a share that ended', async () => {
    vi.useFakeTimers()
    const reads = [[outbound({})], [outbound({ powerEfficientEncoder: false })]]
    const getStats = vi.fn(async () => reads.shift() ?? null)
    const result = detectScreenShareEncoder(getStats, () => true, [2000, 2000, 2000])
    await vi.advanceTimersByTimeAsync(4000)
    await expect(result).resolves.toBe('software')
    expect(getStats).toHaveBeenCalledTimes(2)

    let current = true
    const ended = detectScreenShareEncoder(vi.fn(async () => [outbound({ powerEfficientEncoder: false })]), () => current, [2000])
    current = false
    await vi.advanceTimersByTimeAsync(2000)
    await expect(ended).resolves.toBe('unknown')
  })
})
