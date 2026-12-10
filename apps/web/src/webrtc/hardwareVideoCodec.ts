import { supportsVP9, type VideoCodec } from 'livekit-client'

/**
 * Codec choice for screen shares and the camera. H.264 is the codec graphics cards encode in
 * hardware (NVENC, Quick Sync, AMF, VideoToolbox), so sharing a game or the camera costs the GPU's
 * video engine instead of a CPU core. VP9 and VP8 are encoded in software in every browser.
 * Whether the encoder really is hardware shows only in the sender's statistics once frames are
 * encoded (`powerEfficientEncoder`): `navigator.mediaCapabilities.encodingInfo` reports
 * `powerEfficient: false` for every codec. A device whose H.264 encoder turns out to be software
 * (no graphics card, remote desktop, old driver) uses VP9 for shares and VP8 for the camera from
 * then on; it tries H.264 again after a while, such as after a driver update. Shares and the camera
 * are remembered apart: a graphics card that runs out of encoder sessions for one may still have
 * enough for the other.
 */

export type VideoSourceKind = 'screen' | 'camera'

const SOFTWARE_H264_STORAGE_KEYS: Record<VideoSourceKind, string> = {
  screen: 'voxpery-screen-share-h264-software-at',
  camera: 'voxpery-camera-h264-software-at',
}
const SOFTWARE_H264_RETRY_MS = 30 * 24 * 60 * 60 * 1000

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

export function hasSenderCodec(mimeType: string): boolean {
  if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') return false
  const wanted = mimeType.toLowerCase()
  return RTCRtpSender.getCapabilities('video')?.codecs.some((codec) => codec.mimeType.toLowerCase() === wanted) ?? false
}

export function readSoftwareH264At(source: VideoSourceKind): number | null {
  try {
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
  framesEncoded?: number
  encoderImplementation?: string
  powerEfficientEncoder?: boolean
}

const HARDWARE_ENCODER = /accelerat|mediafoundation|videotoolbox|nvenc|vaapi|d3d1[12]|amf|qsv|quicksync|mediacodec/i
const SOFTWARE_ENCODER = /openh264|libvpx|libaom|dav1d|svt/i

/**
 * Whether the video encoder behind these sender statistics is hardware, as the browser reports it
 * (`powerEfficientEncoder`, false when any simulcast layer is not). Without that field the encoder
 * name decides: a hardware encoder anywhere counts, since Chromium encodes only the smallest camera
 * layer (180p) in software next to hardware ones ("SimulcastEncoderAdapter (OpenH264,
 * D3D12VideoEncodeAccelerator, ...)") and reports that as power efficient. Browsers expose these
 * fields only while the page captures the camera or microphone, so the answer can be unknown.
 */
export function classifyVideoEncoder(reports: RTCStats[]): VideoEncoderKind {
  const encoding = reports.filter((report): report is OutboundVideoStats => {
    const outbound = report as OutboundVideoStats
    return report.type === 'outbound-rtp'
      && (outbound.kind ?? outbound.mediaType) === 'video'
      && (outbound.framesEncoded ?? 0) > 0
  })
  if (encoding.some((report) => report.powerEfficientEncoder === false)) return 'software'
  if (encoding.some((report) => report.powerEfficientEncoder === true)) return 'hardware'
  const implementations = encoding.map((report) => report.encoderImplementation ?? '').filter(Boolean)
  if (implementations.some((name) => HARDWARE_ENCODER.test(name))) return 'hardware'
  if (implementations.some((name) => SOFTWARE_ENCODER.test(name))) return 'software'
  return 'unknown'
}

/**
 * Reads the encoder kind a few times after a video starts: the first frames may not be encoded
 * yet, and a simulcast encoder reports each layer once it is running.
 */
export async function detectVideoEncoder(
  getStats: () => Promise<RTCStats[] | null>,
  isCurrent: () => boolean,
  delaysMs: readonly number[] = [2000, 2000, 2000],
): Promise<VideoEncoderKind> {
  for (const delayMs of delaysMs) {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    if (!isCurrent()) return 'unknown'
    const reports = await getStats().catch(() => null)
    if (!reports) continue
    const kind = classifyVideoEncoder(reports)
    if (kind !== 'unknown') return kind
  }
  return 'unknown'
}
