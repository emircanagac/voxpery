/**
 * Brings the full layer of a running share back quickly after the upload was congested for a moment.
 *
 * WebRTC lowers its upload estimate when the line fills up and raises it again by only about 8 % a
 * second. Until it is back at a few Mbit/s the full layer is not sent at all, then at a bitrate too
 * small for it, so frames are dropped: measured 11 to 18 seconds of 360p and stutter after 5
 * seconds of congestion, with a line that could carry the share all along. WebRTC measures the line
 * anew only when the layers ask for more while little is being sent, and the 360p layer alone
 * already fills the low estimate. So this holds the share back for one second (the full layer off,
 * the small one at a low bitrate; viewers keep a picture) and lets it go: the full layer was smooth
 * again within a second. On a line that really is slow nothing is gained, so tries get rarer.
 */

const CHECK_EVERY_MS = 2_000
/** Checks in a row the full layer must lag before the line is measured again. */
const LAGGING_CHECKS = 2
const PAUSE_MS = 1_000
const PAUSE_SMALL_LAYER_BITRATE = 300_000
const FIRST_RETRY_MS = 5_000
const MAX_RETRY_MS = 300_000
/** How long the full layer must keep up before the next lag counts as a new one. */
const HEALTHY_RESET_MS = 30_000
/** Firefox does not report the estimate; stop asking after this many checks. */
const CHECKS_WITHOUT_ESTIMATE = 5

export type ShareBandwidthSample = {
  /** Frames the capture has handed to the encoder. */
  sourceFrames: number
  /** Frames of the full layer encoded so far. */
  fullFrames: number
  /** WebRTC's upload estimate in bit/s. */
  estimate: number | null
  /** The computer, not the line, holds the full layer back. */
  cpuLimited: boolean
}

type ShareStats = RTCStats & {
  kind?: string
  rid?: string
  frames?: number
  framesEncoded?: number
  qualityLimitationReason?: string
  nominated?: boolean
  availableOutgoingBitrate?: number
}

export function readShareBandwidth(reports: RTCStats[], fullRid: string | undefined): ShareBandwidthSample {
  const sample: ShareBandwidthSample = { sourceFrames: 0, fullFrames: 0, estimate: null, cpuLimited: false }
  for (const report of reports as ShareStats[]) {
    if (report.type === 'media-source' && report.kind === 'video') sample.sourceFrames = report.frames ?? 0
    if (report.type === 'outbound-rtp' && report.kind === 'video' && report.rid === fullRid) {
      sample.fullFrames = report.framesEncoded ?? 0
      sample.cpuLimited = report.qualityLimitationReason === 'cpu'
    }
    if (report.type === 'candidate-pair' && report.nominated && report.availableOutgoingBitrate) sample.estimate = report.availableOutgoingBitrate
  }
  return sample
}

/**
 * Whether the full layer lost over a quarter of the captured frames, or all of them while the screen
 * hardly changes, because WebRTC takes the line for too slow. From about 60 % of the bitrates the
 * layers may use, the full layer was smooth, so a lag above that has another cause.
 */
export function isFullLayerLagging(before: ShareBandwidthSample, now: ShareBandwidthSample, allowedBitrate: number): boolean {
  if (now.cpuLimited || now.estimate === null || now.estimate >= allowedBitrate * 0.6) return false
  const captured = now.sourceFrames - before.sourceFrames
  const sent = now.fullFrames - before.fullFrames
  return captured >= 10 ? sent < captured * 0.75 : captured > 0 && sent === 0
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Both layers are wanted: a viewer watches the full picture (dynacast switches off what nobody does). */
function layersInUse(encodings: RTCRtpEncodingParameters[]): boolean {
  return encodings.length > 1 && encodings.every((encoding) => encoding.active !== false)
}

/** Holds the share back for a second, so WebRTC measures the line when the full layer returns. */
export async function remeasureShareBandwidth(sender: RTCRtpSender): Promise<void> {
  const params = sender.getParameters()
  if (!layersInUse(params.encodings)) return
  const smallBitrate = params.encodings[0].maxBitrate
  params.encodings[0].maxBitrate = PAUSE_SMALL_LAYER_BITRATE
  params.encodings[params.encodings.length - 1].active = false
  await sender.setParameters(params)
  await wait(PAUSE_MS)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = sender.getParameters()
    if (current.encodings.length < 2) return
    const small = current.encodings[0]
    // A quality the sharer picked meanwhile already set the new bitrate.
    if (small.maxBitrate === PAUSE_SMALL_LAYER_BITRATE) small.maxBitrate = smallBitrate
    // LiveKit switched the small layer off as well: nobody watches any more.
    if (small.active !== false) current.encodings[current.encodings.length - 1].active = true
    try {
      await sender.setParameters(current)
      return
    } catch {
      await wait(100)
    }
  }
}

/** Watches a share until `isCurrent` is false. `getSender` is asked every time: a codec change replaces it. */
export async function watchShareBandwidth(
  getSender: () => RTCRtpSender | undefined,
  isCurrent: () => boolean,
): Promise<void> {
  let watched: RTCRtpSender | undefined
  let before: ShareBandwidthSample | null = null
  let lagging = 0
  let withoutEstimate = 0
  let retryMs = FIRST_RETRY_MS
  let nextTryAt = 0
  let healthySince: number | null = null

  for (;;) {
    await wait(CHECK_EVERY_MS)
    if (!isCurrent()) return
    const sender = getSender()
    const encodings = sender?.getParameters().encodings ?? []
    if (!sender || sender !== watched || !layersInUse(encodings)) {
      watched = sender
      before = null
      lagging = 0
      healthySince = null
      if (!sender || !layersInUse(encodings)) continue
    }
    const reports = await sender.getStats().then((stats) => [...stats.values()] as RTCStats[], () => null)
    if (!isCurrent()) return
    if (!reports) continue
    const now = readShareBandwidth(reports, encodings[encodings.length - 1].rid)
    if (now.estimate === null) {
      withoutEstimate += 1
      if (withoutEstimate >= CHECKS_WITHOUT_ESTIMATE) return
      continue
    }
    withoutEstimate = 0
    const allowedBitrate = encodings.reduce((sum, encoding) => sum + (encoding.maxBitrate ?? 0), 0)
    const isLagging = before !== null && isFullLayerLagging(before, now, allowedBitrate)
    before = now
    if (!isLagging) {
      lagging = 0
      healthySince ??= Date.now()
      if (Date.now() - healthySince >= HEALTHY_RESET_MS) retryMs = FIRST_RETRY_MS
      continue
    }
    healthySince = null
    lagging += 1
    if (lagging < LAGGING_CHECKS || Date.now() < nextTryAt) continue
    await remeasureShareBandwidth(sender).catch(() => undefined)
    nextTryAt = Date.now() + retryMs
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS)
    lagging = 0
    before = null
  }
}
