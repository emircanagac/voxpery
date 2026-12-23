import { supportsVP9, type VideoCodec } from 'livekit-client'

/**
 * Codec choice for screen shares and the camera. H.264 is the codec graphics cards encode in
 * hardware (NVENC, Quick Sync, AMF, VideoToolbox), so sharing a game or the camera costs the GPU's
 * video engine instead of a CPU core. VP9 and VP8 are encoded in software in every browser.
 * Whether the encoder really is hardware shows only in the sender's statistics once frames are
 * encoded (`powerEfficientEncoder`): `navigator.mediaCapabilities.encodingInfo` reports
 * `powerEfficient: false` for every codec. A device whose H.264 encoder turns out to be software
 * (no graphics card, remote desktop, old driver) uses VP9 for shares and VP8 for the camera from
 * then on; it tries H.264 again after a day, so a graphics card that was busy or a driver update
 * costs one more restart at most. Shares and the camera are remembered apart: a graphics card that
 * runs out of encoder sessions for one may still have enough for the other.
 *
 * The H.264 profile matters as much as the codec: Chromium encodes Constrained Baseline, which
 * LiveKit picks when it comes first in the offer, in software (OpenH264), and its hardware encoders
 * (D3D12, Media Foundation) take High. `preferH264HighProfile` offers High first.
 */

export type VideoSourceKind = 'screen' | 'camera'

const SOFTWARE_H264_STORAGE_KEYS: Record<VideoSourceKind, string> = {
  screen: 'voxpery-screen-share-software-h264-at',
  camera: 'voxpery-camera-software-h264-at',
}
/** v0.9.0 also wrote these for devices whose graphics card does encode H.264: never read them. */
const RETIRED_SOFTWARE_H264_STORAGE_KEYS: Record<VideoSourceKind, string> = {
  screen: 'voxpery-screen-share-h264-software-at',
  camera: 'voxpery-camera-h264-software-at',
}
const SOFTWARE_H264_RETRY_MS = 24 * 60 * 60 * 1000

export type VideoCodecEnvironment = {
  userAgent: string
  h264Available: boolean
  vp9Available: boolean
  /** When this device last found its H.264 encoder to be software, if it did. */
  h264SoftwareAt: number | null
  now: number
}

export type VideoEncoderKind = 'hardware' | 'software' | 'unknown'

export function chooseVideoCodec(source: VideoSourceKind, env: VideoCodecEnvironment): VideoCodec {
  const userAgent = env.userAgent.toLowerCase()
  // Firefox encodes H.264 in software (OpenH264). Chromium on Linux has no hardware H.264 encoder
  // by default, and Linux desktop builds may not include H.264 at all.
  const firefox = userAgent.includes('firefox') || userAgent.includes('fxios')
  const linux = userAgent.includes('linux') && !userAgent.includes('android')
  const knownSoftware = env.h264SoftwareAt !== null && env.now - env.h264SoftwareAt < SOFTWARE_H264_RETRY_MS
  if (env.h264Available && !firefox && !linux && !knownSoftware) return 'h264'
  // The camera keeps VP8 as before: three simulcast layers of VP9 cost far more in software.
  if (source === 'camera') return 'vp8'
  return env.vp9Available ? 'vp9' : 'vp8'
}

/** The codec a new share or camera on this device would use now. */
export function preferredVideoCodec(source: VideoSourceKind): VideoCodec {
  return chooseVideoCodec(source, {
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    h264Available: hasSenderCodec('video/H264'),
    vp9Available: supportsVP9(),
    h264SoftwareAt: readSoftwareH264At(source),
    now: Date.now(),
  })
}

type CodecCapability = RTCRtpCapabilities['codecs'][number]

const isH264 = (codec: CodecCapability) => codec.mimeType.toLowerCase() === 'video/h264'
/** profile_idc 100 (High) in an H.264 `profile-level-id`. */
const isH264High = (codec: CodecCapability) => isH264(codec) && /(?:^|;)\s*profile-level-id=64/i.test(codec.sdpFmtpLine ?? '')

/**
 * The sender's codec list with H.264 High moved ahead of the other H.264 profiles, or null when
 * nothing would change. A browser lists High only where a hardware encoder provides it (OpenH264
 * has no High profile), so devices without one keep the browser's order.
 */
export function orderH264HighProfileFirst(codecs: readonly CodecCapability[]): CodecCapability[] | null {
  const firstH264 = codecs.findIndex(isH264)
  if (firstH264 < 0 || isH264High(codecs[firstH264])) return null
  const high = codecs.filter(isH264High)
  if (high.length === 0) return null
  const rest = codecs.filter((codec) => !isH264High(codec))
  return [...rest.slice(0, firstH264), ...high, ...rest.slice(firstH264)]
}

let h264HighProfilePreferred = false

/**
 * Makes LiveKit's video senders offer H.264 High before Constrained Baseline. LiveKit answers with
 * the first H.264 profile offered, and the browser offers Constrained Baseline first, which Chromium
 * encodes in software. LiveKit has no hook for a sender's codec order, so this wraps
 * `RTCPeerConnection.addTransceiver` once and reorders only send-only video transceivers.
 */
export function preferH264HighProfile(): void {
  if (h264HighProfilePreferred) return
  if (typeof RTCPeerConnection === 'undefined' || typeof RTCRtpSender === 'undefined') return
  if (typeof RTCRtpSender.getCapabilities !== 'function') return
  h264HighProfilePreferred = true
  const addTransceiver = RTCPeerConnection.prototype.addTransceiver
  RTCPeerConnection.prototype.addTransceiver = function preferHighProfile(
    this: RTCPeerConnection,
    trackOrKind: MediaStreamTrack | string,
    init?: RTCRtpTransceiverInit,
  ): RTCRtpTransceiver {
    const transceiver = addTransceiver.call(this, trackOrKind, init)
    const kind = typeof trackOrKind === 'string' ? trackOrKind : trackOrKind.kind
    if (kind === 'video' && init?.direction === 'sendonly' && typeof transceiver.setCodecPreferences === 'function') {
      const codecs = RTCRtpSender.getCapabilities('video')?.codecs
      const ordered = codecs ? orderH264HighProfileFirst(codecs) : null
      try {
        if (ordered) transceiver.setCodecPreferences(ordered)
      } catch {
        // The browser's own order stays; H.264 may then be encoded in software.
      }
    }
    return transceiver
  }
}

export function hasSenderCodec(mimeType: string): boolean {
  if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') return false
  const wanted = mimeType.toLowerCase()
  return RTCRtpSender.getCapabilities('video')?.codecs.some((codec) => codec.mimeType.toLowerCase() === wanted) ?? false
}

export function readSoftwareH264At(source: VideoSourceKind): number | null {
  try {
    localStorage.removeItem(RETIRED_SOFTWARE_H264_STORAGE_KEYS[source])
    const value = Number(localStorage.getItem(SOFTWARE_H264_STORAGE_KEYS[source]))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function rememberSoftwareH264(source: VideoSourceKind, now = Date.now()): void {
  try {
    localStorage.setItem(SOFTWARE_H264_STORAGE_KEYS[source], String(now))
  } catch {
    // Without storage the next share or camera tries H.264 again.
  }
}

type OutboundVideoStats = RTCStats & {
  kind?: string
  mediaType?: string
  rid?: string
  frameWidth?: number
  frameHeight?: number
  framesEncoded?: number
  encoderImplementation?: string
  powerEfficientEncoder?: boolean
}

const HARDWARE_ENCODER = /accelerat|mediafoundation|videotoolbox|nvenc|vaapi|d3d1[12]|amf|qsv|quicksync|mediacodec/i
const SOFTWARE_ENCODER = /openh264|libvpx|libaom|dav1d|svt/i
/** LiveKit's name for the smallest simulcast layer. */
const SMALLEST_LAYER_RID = 'q'
const MIN_JUDGED_SIDE = 360

/**
 * Whether the video encoder behind these sender statistics is hardware, as the browser reports it
 * (`powerEfficientEncoder`). Without that field the encoder name decides: a hardware encoder
 * anywhere counts, since Chromium encodes only the smallest camera layer (180p) in software next to
 * hardware ones ("SimulcastEncoderAdapter (OpenH264, D3D12VideoEncodeAccelerator, ...)") and reports
 * that as power efficient. Browsers expose these fields only while the page captures the camera or
 * microphone, so the answer can be unknown.
 *
 * Only the large layers count, and only from 360p up. Graphics cards refuse very small pictures, so
 * Chromium encodes those in software and moves to the graphics card by itself once the picture
 * grows; a shared full-screen game can be captured as 2x2 pixels for its first 15 seconds.
 */
export function classifyVideoEncoder(reports: RTCStats[]): VideoEncoderKind {
  const encoding = reports.filter((report): report is OutboundVideoStats => {
    const outbound = report as OutboundVideoStats
    return report.type === 'outbound-rtp'
      && (outbound.kind ?? outbound.mediaType) === 'video'
      && (outbound.framesEncoded ?? 0) > 0
      && outbound.rid !== SMALLEST_LAYER_RID
      && Math.min(outbound.frameWidth ?? 0, outbound.frameHeight ?? 0) >= MIN_JUDGED_SIDE
  })
  if (encoding.some((report) => report.powerEfficientEncoder === false)) return 'software'
  if (encoding.some((report) => report.powerEfficientEncoder === true)) return 'hardware'
  const implementations = encoding.map((report) => report.encoderImplementation ?? '').filter(Boolean)
  if (implementations.some((name) => HARDWARE_ENCODER.test(name))) return 'hardware'
  if (implementations.some((name) => SOFTWARE_ENCODER.test(name))) return 'software'
  return 'unknown'
}

/** Software must show this many times in a row: changing the codec restarts the picture for every
 * viewer, and an encoder can be software for a moment while it is set up again. */
const SOFTWARE_READS_NEEDED = 3
/** Every 2 seconds for half a minute, then every 10 seconds for five minutes: a picture can stay
 * too small to judge for a while, and nothing is encoded until somebody watches. */
const ENCODER_CHECK_DELAYS_MS: readonly number[] = [
  ...Array<number>(15).fill(2000),
  ...Array<number>(30).fill(10_000),
]

/**
 * Reads the encoder kind after a video starts until it is known: hardware counts at once, software
 * only after several reads in a row.
 */
export async function detectVideoEncoder(
  getStats: () => Promise<RTCStats[] | null>,
  isCurrent: () => boolean,
  delaysMs: readonly number[] = ENCODER_CHECK_DELAYS_MS,
): Promise<VideoEncoderKind> {
  let softwareReads = 0
  for (const delayMs of delaysMs) {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (!isCurrent()) return 'unknown'
    const reports = await getStats().catch(() => null)
    const kind = reports ? classifyVideoEncoder(reports) : 'unknown'
    if (kind === 'hardware') return kind
    softwareReads = kind === 'software' ? softwareReads + 1 : 0
    if (softwareReads >= SOFTWARE_READS_NEEDED) return kind
  }
  return 'unknown'
}
