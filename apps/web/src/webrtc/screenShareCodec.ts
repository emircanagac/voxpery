import type { VideoCodec } from 'livekit-client'

/**
 * Screen share codec choice. H.264 is the codec graphics cards encode in hardware (NVENC, Quick
 * Sync, AMF, VideoToolbox), so sharing a game costs the GPU's video engine instead of a CPU core.
 * VP9 and VP8 are encoded in software in every browser. Whether the encoder really is hardware
 * shows only in the sender's statistics once frames are encoded (`powerEfficientEncoder`):
 * `navigator.mediaCapabilities.encodingInfo` reports `powerEfficient: false` for every codec. A
 * device whose H.264 encoder turns out to be software (no graphics card, remote desktop, old
 * driver) shares with VP9 from then on; it tries H.264 again after a while, such as after a driver
 * update.
 */

const SOFTWARE_H264_STORAGE_KEY = 'voxpery-screen-share-h264-software-at'
const SOFTWARE_H264_RETRY_MS = 30 * 24 * 60 * 60 * 1000

export type ScreenShareCodecEnvironment = {
  userAgent: string
  h264Available: boolean
  vp9Available: boolean
  /** When this device last found its H.264 encoder to be software, if it did. */
  h264SoftwareAt: number | null
  now: number
}

export type ScreenShareEncoderKind = 'hardware' | 'software' | 'unknown'

export function chooseScreenShareCodec(env: ScreenShareCodecEnvironment): VideoCodec {
  const userAgent = env.userAgent.toLowerCase()
  // Firefox encodes H.264 in software (OpenH264). Chromium on Linux has no hardware H.264 encoder
  // by default, and Linux desktop builds may not include H.264 at all.
  const firefox = userAgent.includes('firefox') || userAgent.includes('fxios')
  const linux = userAgent.includes('linux') && !userAgent.includes('android')
  const knownSoftware = env.h264SoftwareAt !== null && env.now - env.h264SoftwareAt < SOFTWARE_H264_RETRY_MS
  if (env.h264Available && !firefox && !linux && !knownSoftware) return 'h264'
  return env.vp9Available ? 'vp9' : 'vp8'
}

export function hasSenderCodec(mimeType: string): boolean {
  if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') return false
  const wanted = mimeType.toLowerCase()
  return RTCRtpSender.getCapabilities('video')?.codecs.some((codec) => codec.mimeType.toLowerCase() === wanted) ?? false
}

export function readSoftwareH264At(): number | null {
  try {
    const value = Number(localStorage.getItem(SOFTWARE_H264_STORAGE_KEY))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function rememberSoftwareH264(now = Date.now()): void {
  try {
    localStorage.setItem(SOFTWARE_H264_STORAGE_KEY, String(now))
  } catch {
    // Without storage the next share tries H.264 again.
  }
}

type OutboundVideoStats = RTCStats & {
  kind?: string
  mediaType?: string
  framesEncoded?: number
  encoderImplementation?: string
  powerEfficientEncoder?: boolean
}

const HARDWARE_ENCODER = /accelerat|mediafoundation|videotoolbox|nvenc|vaapi|d3d1[12]|amf|qsv|quicksync|mediacodec/i
const SOFTWARE_ENCODER = /openh264|libvpx|libaom|dav1d|svt/i

/**
 * Whether the video encoder behind these sender statistics is hardware. A simulcast encoder
 * counts as hardware only when every layer is. Browsers expose these fields only while the page
 * captures the camera or microphone, so the answer can be unknown.
 */
export function classifyScreenShareEncoder(reports: RTCStats[]): ScreenShareEncoderKind {
  const encoding = reports.filter((report): report is OutboundVideoStats => {
    const outbound = report as OutboundVideoStats
    return report.type === 'outbound-rtp'
      && (outbound.kind ?? outbound.mediaType) === 'video'
      && (outbound.framesEncoded ?? 0) > 0
  })
  if (encoding.some((report) => report.powerEfficientEncoder === false)) return 'software'
  if (encoding.some((report) => report.powerEfficientEncoder === true)) return 'hardware'
  const implementations = encoding.map((report) => report.encoderImplementation ?? '').filter(Boolean)
  if (implementations.some((name) => SOFTWARE_ENCODER.test(name))) return 'software'
  if (implementations.some((name) => HARDWARE_ENCODER.test(name))) return 'hardware'
  return 'unknown'
}

/**
 * Reads the encoder kind a few times after a share starts: the first frames may not be encoded
 * yet, and a simulcast encoder reports each layer once it is running.
 */
export async function detectScreenShareEncoder(
  getStats: () => Promise<RTCStats[] | null>,
  isCurrent: () => boolean,
  delaysMs: readonly number[] = [2000, 2000, 2000],
): Promise<ScreenShareEncoderKind> {
  for (const delayMs of delaysMs) {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (!isCurrent()) return 'unknown'
    const reports = await getStats().catch(() => null)
    if (!reports) continue
    const kind = classifyScreenShareEncoder(reports)
    if (kind !== 'unknown') return kind
  }
  return 'unknown'
}
