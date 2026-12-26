/**
 * Brings the full picture of a running share or camera back quickly after the upload was congested
 * for a moment, and settles a share on its 720p layer when the upload stays too slow.
 *
 * WebRTC lowers its upload estimate when the line fills up and raises it again by only about 8 % a
 * second. Until it is back at a few Mbit/s the full layer is not sent at all, then at a bitrate too
 * small for it, blocky and with half of its frames: measured over 20 seconds after the line was
 * fine again. WebRTC measures the line anew only when the layers ask for more while little is being
 * sent. So this keeps only the smallest layer for one second, at a low bitrate and frame rate
 * (viewers keep a picture), and then gives everything back: full quality was there after a second.
 *
 * On a line that really is slow nothing is gained, so tries get rarer. A share then sends only its
 * 720p layer in between: smooth, instead of a 1080p picture without the bits for it. That layer
 * keeps its size, so on a line too slow even for 720p frames are dropped.
 */

const CHECK_EVERY_MS = 2_000
/** Checks in a row the full layer must lag before the line is measured again. */
const LAGGING_CHECKS = 2
const PAUSE_MS = 1_000
/** WebRTC has measured the line this long after the layers are back. */
const MEASURED_AFTER_MS = 500
/** What the smallest layer sends during the pause; below what it needs WebRTC would shrink it. */
const PAUSE_BITRATE = { screen: 600_000, camera: 120_000 }
const PAUSE_FRAMERATE = 10
/** With less than this part of the bitrates the layers may use, the full layer of a share is not worth sending. */
const FULL_LAYER_ESTIMATE = 0.45
/** Each try costs a second or two of a poorer picture, so on a line that stays slow they get rarer. */
const RETRY = {
  screen: { firstMs: 5_000, growth: 2, maxMs: 120_000 },
  camera: { firstMs: 4_000, growth: 1.5, maxMs: 60_000 },
}
/** A full layer that lags again this soon after a measurement cannot be carried by the line. */
const LAGGING_AGAIN_MS = 15_000
/** How long the full layer must keep up before the next lag counts as a new one. */
const HEALTHY_RESET_MS = 30_000
/** Firefox does not report the estimate; stop asking after this many checks. */
const CHECKS_WITHOUT_ESTIMATE = 5

export type UploadVideoKind = 'screen' | 'camera'

export type UploadSample = {
  /** Frames the capture has handed to the encoder. */
  sourceFrames: number
  /** Frames of the full layer encoded so far. */
  fullFrames: number
  /** WebRTC's upload estimate in bit/s. */
  estimate: number | null
  /** The computer, not the line, holds the full layer back. */
  cpuLimited: boolean
}

type SenderStats = RTCStats & {
  kind?: string
  rid?: string
  frames?: number
  framesEncoded?: number
  qualityLimitationReason?: string
  nominated?: boolean
  availableOutgoingBitrate?: number
}

export function readUploadSample(reports: RTCStats[], fullRid: string | undefined): UploadSample {
  const sample: UploadSample = { sourceFrames: 0, fullFrames: 0, estimate: null, cpuLimited: false }
  for (const report of reports as SenderStats[]) {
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
export function isFullLayerLagging(before: UploadSample, now: UploadSample, allowedBitrate: number): boolean {
  if (now.cpuLimited || now.estimate === null || now.estimate >= allowedBitrate * 0.6) return false
  const captured = now.sourceFrames - before.sourceFrames
  const sent = now.fullFrames - before.fullFrames
  return captured >= 10 ? sent < captured * 0.75 : captured > 0 && sent === 0
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The highest layer that is wanted: dynacast switches off what nobody watches. -1 without layers to choose from. */
function fullLayerIndex(encodings: RTCRtpEncodingParameters[]): number {
  if (encodings.length < 2 || encodings[0].active === false) return -1
  const full = encodings.map((encoding) => encoding.active !== false).lastIndexOf(true)
  return full > 0 ? full : -1
}

async function readSample(sender: RTCRtpSender, fullRid: string | undefined): Promise<UploadSample | null> {
  const reports = await sender.getStats().then((stats) => [...stats.values()] as RTCStats[], () => null)
  return reports && readUploadSample(reports, fullRid)
}

const allowedBitrate = (encodings: RTCRtpEncodingParameters[]) => (
  encodings.reduce((sum, encoding) => sum + (encoding.active === false ? 0 : encoding.maxBitrate ?? 0), 0)
)

/** `setParameters` needs parameters read just before; a layer switch in between makes it fail once. */
async function changeEncodings(sender: RTCRtpSender, change: (params: RTCRtpSendParameters) => void): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const params = sender.getParameters()
    if (params.encodings.length < 2) return
    change(params)
    try {
      await sender.setParameters(params)
      return
    } catch {
      await wait(100)
    }
  }
}

/**
 * Keeps only the smallest layer for a second, so WebRTC measures the line when the others return.
 * `full` is the highest layer to give back.
 */
export async function remeasureUpload(sender: RTCRtpSender, kind: UploadVideoKind, full: number): Promise<void> {
  const { encodings: before, degradationPreference } = sender.getParameters()
  const small = before[0]
  const pauseBitrate = Math.min(small.maxBitrate ?? Infinity, PAUSE_BITRATE[kind])
  const pauseFramerate = Math.min(small.maxFramerate ?? Infinity, PAUSE_FRAMERATE)
  await changeEncodings(sender, (params) => {
    params.degradationPreference = 'maintain-resolution'
    params.encodings.forEach((encoding, index) => {
      if (index > 0) encoding.active = false
    })
    params.encodings[0].maxBitrate = pauseBitrate
    params.encodings[0].maxFramerate = pauseFramerate
  })
  await wait(PAUSE_MS)
  await changeEncodings(sender, (params) => {
    params.degradationPreference = degradationPreference
    const current = params.encodings[0]
    // A quality the sharer picked meanwhile already set the new values.
    if (current.maxBitrate === pauseBitrate) current.maxBitrate = small.maxBitrate
    if (current.maxFramerate === pauseFramerate) current.maxFramerate = small.maxFramerate
    // LiveKit switched the smallest layer off as well: nobody watches any more.
    if (current.active === false) return
    params.encodings.forEach((encoding, index) => {
      if (index <= full) encoding.active = true
    })
  })
}

/** Watches a share or camera until `isCurrent` is false. `getSender` is asked every time: a codec change replaces it. */
export async function watchUploadBandwidth(
  kind: UploadVideoKind,
  getSender: () => RTCRtpSender | undefined,
  isCurrent: () => boolean,
): Promise<void> {
  let watched: RTCRtpSender | undefined
  let watchedFull = -1
  let before: UploadSample | null = null
  let lagging = 0
  let withoutEstimate = 0
  let retryMs = RETRY[kind].firstMs
  let nextTryAt = 0
  let measuredAt = -Infinity
  let healthySince: number | null = null
  /** The full layer this switched off, and what the share did about a slow line before that. */
  type Held = { full: number; degradationPreference: RTCDegradationPreference | undefined }
  let held = null as Held | null

  const startOver = () => {
    before = null
    lagging = 0
    healthySince = null
  }
  const hold = async (sender: RTCRtpSender, full: number) => {
    held = { full, degradationPreference: sender.getParameters().degradationPreference }
    await changeEncodings(sender, (params) => {
      params.degradationPreference = 'maintain-resolution'
      params.encodings[full].active = false
    })
  }
  const release = async (sender: RTCRtpSender) => {
    const degradationPreference = held?.degradationPreference
    held = null
    await changeEncodings(sender, (params) => { params.degradationPreference = degradationPreference })
  }
  const measure = async (sender: RTCRtpSender, full: number) => {
    await remeasureUpload(sender, kind, full)
    measuredAt = Date.now()
    nextTryAt = measuredAt + retryMs
    retryMs = Math.min(retryMs * RETRY[kind].growth, RETRY[kind].maxMs)
    startOver()
    if (kind !== 'screen') return
    await wait(MEASURED_AFTER_MS)
    if (!isCurrent()) return
    const encodings = sender.getParameters().encodings
    if (fullLayerIndex(encodings) !== full) return
    const estimate = (await readSample(sender, encodings[full].rid))?.estimate ?? null
    if (estimate !== null && estimate < allowedBitrate(encodings) * FULL_LAYER_ESTIMATE) await hold(sender, full)
  }

  for (;;) {
    await wait(CHECK_EVERY_MS)
    if (!isCurrent()) return
    const sender = getSender()
    const encodings = sender?.getParameters().encodings ?? []
    const full = fullLayerIndex(encodings)
    if (sender !== watched || full !== watchedFull) startOver()
    if (sender !== watched) held = null
    watched = sender
    watchedFull = full
    if (!sender) continue

    if (held) {
      // Viewers came or went: LiveKit set the layers again.
      if (full >= held.full || encodings[0]?.active === false) {
        await release(sender)
      } else if (Date.now() >= nextTryAt) {
        const target = held.full
        await release(sender)
        await measure(sender, target)
      }
      continue
    }
    if (full < 0) continue

    const now = await readSample(sender, encodings[full].rid)
    if (!isCurrent()) return
    if (!now) continue
    if (now.estimate === null) {
      withoutEstimate += 1
      if (withoutEstimate >= CHECKS_WITHOUT_ESTIMATE) return
      continue
    }
    withoutEstimate = 0
    const isLagging = before !== null && isFullLayerLagging(before, now, allowedBitrate(encodings))
    before = now
    if (!isLagging) {
      lagging = 0
      healthySince ??= Date.now()
      if (Date.now() - healthySince >= HEALTHY_RESET_MS) retryMs = RETRY[kind].firstMs
      continue
    }
    healthySince = null
    lagging += 1
    if (lagging < LAGGING_CHECKS) continue
    if (kind === 'screen' && Date.now() - measuredAt < LAGGING_AGAIN_MS) {
      nextTryAt = Date.now() + retryMs
      await hold(sender, full)
    } else if (Date.now() >= nextTryAt) await measure(sender, full)
  }
}
