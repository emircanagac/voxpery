/**
 * Ends the freeze of a shared game after a sudden scene change, in a browser.
 *
 * The H.264 encoder of a graphics card sends far more than it was asked for when the picture changes
 * at once. WebRTC then drops frames before they reach the encoder until the excess is paid back: 2 fps
 * for a second or two, in both layers. The Windows desktop app switches this frame dropper off
 * (`WEBVIEW2_ARGS`), which a web page cannot do. But WebRTC starts it afresh whenever the sender gets
 * new parameters, so as soon as frames go missing the frame rate limit moves by one and the next
 * frames pass. A steady stream is only watched.
 */

const CHECK_EVERY_MS = 250
/** Captured frames between two checks that say something; a still screen gives fewer. */
const MIN_CAPTURED = 5
/** Below this part of the captured frames the encoder is being kept from its work. */
const KEPT_SHARE = 0.6
/** A browser without these statistics (Firefox) is not asked for ever. */
const CHECKS_WITHOUT_FRAMES = 8

export type ShareFrames = {
  /** Frames the capture has handed to WebRTC. */
  captured: number
  /** Frames of the full layer encoded so far. */
  encoded: number
  /** The computer is too slow, or the line leaves the full layer nothing (`screenShareBandwidth.ts`). */
  heldBack: boolean
}

type ShareStats = RTCStats & {
  kind?: string
  rid?: string
  frames?: number
  framesEncoded?: number
  qualityLimitationReason?: string
  targetBitrate?: number
}

export function readShareFrames(reports: Iterable<RTCStats>, fullRid: string | undefined): ShareFrames | null {
  let captured: number | undefined
  let encoded: number | undefined
  let heldBack = false
  for (const report of reports as Iterable<ShareStats>) {
    if (report.type === 'media-source' && report.kind === 'video') captured = report.frames
    if (report.type === 'outbound-rtp' && report.kind === 'video' && report.rid === fullRid) {
      encoded = report.framesEncoded
      heldBack = report.qualityLimitationReason === 'cpu' || report.targetBitrate === 0
    }
  }
  return captured === undefined || encoded === undefined ? null : { captured, encoded, heldBack }
}

export function areFramesDropped(before: ShareFrames, now: ShareFrames): boolean {
  const captured = now.captured - before.captured
  return !now.heldBack && captured >= MIN_CAPTURED && now.encoded - before.encoded < captured * KEPT_SHARE
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Moves the full layer's frame rate limit by one: 60 to 59 and back. */
async function restartFrameDropper(sender: RTCRtpSender): Promise<void> {
  const params = sender.getParameters()
  const full = params.encodings[params.encodings.length - 1]
  if (!full?.maxFramerate) return
  full.maxFramerate += full.maxFramerate % 2 ? 1 : -1
  await sender.setParameters(params)
}

/** Watches a share until `isCurrent` is false. `getSender` is asked every time: a codec change replaces it. */
export async function watchShareFrameDrops(
  getSender: () => RTCRtpSender | undefined,
  isCurrent: () => boolean,
): Promise<void> {
  let watched: RTCRtpSender | undefined
  let before: ShareFrames | null = null
  let withoutFrames = 0

  for (;;) {
    await wait(CHECK_EVERY_MS)
    if (!isCurrent()) return
    const sender = getSender()
    const encodings = sender?.getParameters().encodings ?? []
    const full = encodings[encodings.length - 1]
    // Nobody watches the full picture: no frames of it are expected.
    if (!sender || sender !== watched || !full || full.active === false) {
      watched = sender
      before = null
      if (!sender || !full || full.active === false) continue
    }
    const reports = await sender.getStats().then((stats) => [...stats.values()] as RTCStats[], () => null)
    if (!isCurrent()) return
    if (!reports) continue
    const now = readShareFrames(reports, full.rid)
    if (!now) {
      withoutFrames += 1
      if (withoutFrames >= CHECKS_WITHOUT_FRAMES) return
      continue
    }
    withoutFrames = 0
    const dropped = before !== null && areFramesDropped(before, now)
    before = now
    if (dropped) await restartFrameDropper(sender).catch(() => undefined)
  }
}
