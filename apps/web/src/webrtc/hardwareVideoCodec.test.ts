import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chooseVideoCodec,
  classifyVideoEncoder,
  detectVideoEncoder,
  orderH264HighProfileFirst,
  preferH264HighProfile,
  readSoftwareH264At,
  rememberSoftwareH264,
  type VideoCodecEnvironment,
} from './hardwareVideoCodec'

const WINDOWS_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'
const MAC_WEBVIEW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const LINUX_CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
const WINDOWS_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
const DAY = 24 * 60 * 60 * 1000

function env(overrides: Partial<VideoCodecEnvironment> = {}): VideoCodecEnvironment {
  return { userAgent: WINDOWS_EDGE, h264Available: true, vp9Available: true, h264SoftwareAt: null, now: 100 * DAY, ...overrides }
}

function outbound(fields: Record<string, unknown>): RTCStats {
  return { id: String(Math.random()), timestamp: 0, type: 'outbound-rtp', kind: 'video', framesEncoded: 30, frameWidth: 1920, frameHeight: 1080, ...fields } as RTCStats
}

describe('video codec choice', () => {
  afterEach(() => {
    localStorage.clear()
    vi.useRealTimers()
  })

  it('uses H.264 on Windows and macOS', () => {
    expect(chooseVideoCodec('screen', env())).toBe('h264')
    expect(chooseVideoCodec('screen', env({ userAgent: MAC_WEBVIEW }))).toBe('h264')
    expect(chooseVideoCodec('camera', env())).toBe('h264')
  })

  it('keeps VP9 or VP8 where H.264 would be software', () => {
    expect(chooseVideoCodec('screen', env({ userAgent: LINUX_CHROME }))).toBe('vp9')
    expect(chooseVideoCodec('screen', env({ userAgent: WINDOWS_FIREFOX, vp9Available: false }))).toBe('vp8')
    expect(chooseVideoCodec('screen', env({ h264Available: false }))).toBe('vp9')
    // The camera falls back to VP8, never VP9.
    expect(chooseVideoCodec('camera', env({ userAgent: LINUX_CHROME }))).toBe('vp8')
    expect(chooseVideoCodec('camera', env({ userAgent: WINDOWS_FIREFOX }))).toBe('vp8')
  })

  it('skips H.264 for a day after this device found it to be software', () => {
    expect(chooseVideoCodec('screen', env({ h264SoftwareAt: 99.5 * DAY }))).toBe('vp9')
    expect(chooseVideoCodec('camera', env({ h264SoftwareAt: 99.5 * DAY }))).toBe('vp8')
    expect(chooseVideoCodec('screen', env({ h264SoftwareAt: 99 * DAY }))).toBe('h264')
  })

  it('remembers a software H.264 encoder for shares and the camera apart', () => {
    expect(readSoftwareH264At('screen')).toBeNull()
    rememberSoftwareH264('camera', 1234)
    expect(readSoftwareH264At('camera')).toBe(1234)
    expect(readSoftwareH264At('screen')).toBeNull()
  })

  it('ignores and deletes what v0.9.0 remembered', () => {
    localStorage.setItem('voxpery-screen-share-h264-software-at', String(Date.now()))
    localStorage.setItem('voxpery-camera-h264-software-at', String(Date.now()))
    expect(readSoftwareH264At('screen')).toBeNull()
    expect(readSoftwareH264At('camera')).toBeNull()
    expect(localStorage).toHaveLength(0)
  })
})

describe('video encoder check', () => {
  it('reads the power efficiency the browser reports', () => {
    expect(classifyVideoEncoder([
      outbound({ rid: 'q', frameWidth: 640, frameHeight: 360, powerEfficientEncoder: true }),
      outbound({ rid: 'h', powerEfficientEncoder: true }),
    ])).toBe('hardware')
    expect(classifyVideoEncoder([
      outbound({ rid: 'q', frameWidth: 640, frameHeight: 360, powerEfficientEncoder: false }),
      outbound({ rid: 'h', powerEfficientEncoder: false }),
    ])).toBe('software')
  })

  it('judges only the large layers, from 360p up', () => {
    const small = { rid: 'q', frameWidth: 640, frameHeight: 360, powerEfficientEncoder: false }
    expect(classifyVideoEncoder([outbound(small), outbound({ rid: 'h', powerEfficientEncoder: true })])).toBe('hardware')
    // Nobody watches the full picture yet: its layer is paused.
    expect(classifyVideoEncoder([outbound(small), outbound({ rid: 'h', framesEncoded: 0, powerEfficientEncoder: false })])).toBe('unknown')
    // A full-screen game window is captured as 2x2 pixels at first.
    expect(classifyVideoEncoder([outbound({ rid: 'h', frameWidth: 2, frameHeight: 2, powerEfficientEncoder: false })])).toBe('unknown')
    expect(classifyVideoEncoder([outbound({ rid: 'h', frameWidth: undefined, frameHeight: undefined, powerEfficientEncoder: false })])).toBe('unknown')
  })

  it('falls back to the encoder name and ignores streams that encoded nothing yet', () => {
    expect(classifyVideoEncoder([outbound({ encoderImplementation: 'OpenH264' })])).toBe('software')
    expect(classifyVideoEncoder([outbound({ encoderImplementation: 'SimulcastEncoderAdapter (libvpx, libvpx)' })])).toBe('software')
    // Chromium encodes the 180p camera layer in software next to hardware layers.
    expect(classifyVideoEncoder([
      outbound({ encoderImplementation: 'SimulcastEncoderAdapter (OpenH264, D3D12VideoEncodeAccelerator, D3D12VideoEncodeAccelerator)' }),
    ])).toBe('hardware')
    expect(classifyVideoEncoder([
      outbound({ encoderImplementation: 'SimulcastEncoderAdapter (MediaFoundationVideoEncodeAccelerator, MediaFoundationVideoEncodeAccelerator)' }),
    ])).toBe('hardware')
    expect(classifyVideoEncoder([outbound({ framesEncoded: 0, powerEfficientEncoder: false })])).toBe('unknown')
    expect(classifyVideoEncoder([outbound({ kind: 'audio', powerEfficientEncoder: false })])).toBe('unknown')
    expect(classifyVideoEncoder([outbound({})])).toBe('unknown')
  })

  const software = () => outbound({ powerEfficientEncoder: false })
  const hardware = () => outbound({ powerEfficientEncoder: true })
  const tiny = () => outbound({ frameWidth: 2, frameHeight: 2, powerEfficientEncoder: false })
  async function detect(reads: (RTCStats | null)[]) {
    vi.useFakeTimers()
    const getStats = vi.fn(async () => {
      const next = reads.shift()
      return next ? [next] : null
    })
    const result = detectVideoEncoder(getStats, () => true)
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    return { kind: await result, reads: getStats.mock.calls.length }
  }

  it('believes a software encoder only after three reads in a row', async () => {
    expect(await detect([outbound({}), software(), software(), software()])).toEqual({ kind: 'software', reads: 4 })
    expect(await detect([software(), software(), hardware()])).toEqual({ kind: 'hardware', reads: 3 })
    expect(await detect([software(), null, software(), software(), hardware()])).toEqual({ kind: 'hardware', reads: 5 })
  })

  it('waits for a picture large enough for the graphics card', async () => {
    expect(await detect([...Array.from({ length: 8 }, tiny), hardware()])).toEqual({ kind: 'hardware', reads: 9 })
    expect(await detect(Array.from({ length: 100 }, tiny))).toEqual({ kind: 'unknown', reads: 45 })
  })

  it('stops for a share that ended', async () => {
    vi.useFakeTimers()

    let current = true
    const ended = detectVideoEncoder(vi.fn(async () => [software()]), () => current, [2000])
    current = false
    await vi.advanceTimersByTimeAsync(2000)
    await expect(ended).resolves.toBe('unknown')
  })
})

const codec = (mimeType: string, sdpFmtpLine?: string) => ({ mimeType, clockRate: 90000, sdpFmtpLine })
const h264 = (profile: string, mode = 1) => codec('video/H264', `level-asymmetry-allowed=1;packetization-mode=${mode};profile-level-id=${profile}`)
// Chromium 158 on Windows with an NVIDIA card: High comes from the hardware encoder, last.
const CHROMIUM_CODECS = [
  codec('video/VP8'), codec('video/rtx', 'apt=96'), codec('video/VP9', 'profile-id=0'),
  h264('42001f'), h264('42001f', 0), h264('42e01f'), h264('42e01f', 0), h264('4d001f'), h264('4d001f', 0),
  codec('video/AV1'), h264('640033'), codec('video/red'), codec('video/ulpfec'),
]

describe('H.264 profile order', () => {
  it('moves High ahead of the other H.264 profiles and keeps everything else in place', () => {
    const ordered = orderH264HighProfileFirst(CHROMIUM_CODECS)
    expect(ordered?.map((entry) => entry.sdpFmtpLine?.match(/profile-level-id=(\w+)/)?.[1] ?? entry.mimeType)).toEqual([
      'video/VP8', 'video/rtx', 'video/VP9', '640033', '42001f', '42001f', '42e01f', '42e01f', '4d001f', '4d001f',
      'video/AV1', 'video/red', 'video/ulpfec',
    ])
    expect(ordered).toHaveLength(CHROMIUM_CODECS.length)
  })

  it('changes nothing without a High profile or when High already comes first', () => {
    expect(orderH264HighProfileFirst(CHROMIUM_CODECS.filter((entry) => !entry.sdpFmtpLine?.includes('=6400')))).toBeNull()
    expect(orderH264HighProfileFirst([codec('video/VP8'), h264('640033'), h264('42e01f')])).toBeNull()
    expect(orderH264HighProfileFirst([codec('video/VP8'), codec('video/VP9')])).toBeNull()
  })
})

describe('H.264 High profile preference', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reorders the codecs of send-only video transceivers only', () => {
    const transceivers: { setCodecPreferences: ReturnType<typeof vi.fn> }[] = []
    class FakePeerConnection {
      addTransceiver() {
        const transceiver = { setCodecPreferences: vi.fn() }
        transceivers.push(transceiver)
        return transceiver
      }
    }
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection)
    vi.stubGlobal('RTCRtpSender', { getCapabilities: () => ({ codecs: CHROMIUM_CODECS, headerExtensions: [] }) })
    preferH264HighProfile()
    preferH264HighProfile()

    const pc = new FakePeerConnection() as unknown as RTCPeerConnection
    pc.addTransceiver('video', { direction: 'sendonly' })
    pc.addTransceiver({ kind: 'video' } as MediaStreamTrack, { direction: 'sendonly' })
    pc.addTransceiver('audio', { direction: 'sendonly' })
    pc.addTransceiver('video', { direction: 'recvonly' })

    expect(transceivers[0].setCodecPreferences).toHaveBeenCalledWith(orderH264HighProfileFirst(CHROMIUM_CODECS))
    expect(transceivers[1].setCodecPreferences).toHaveBeenCalledTimes(1)
    expect(transceivers[2].setCodecPreferences).not.toHaveBeenCalled()
    expect(transceivers[3].setCodecPreferences).not.toHaveBeenCalled()
  })
})
