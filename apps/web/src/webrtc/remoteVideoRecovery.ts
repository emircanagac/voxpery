/**
 * Brings a watched share or camera back to full quality soon after a weak moment.
 *
 * When a viewer's line gets weak, the LiveKit server sends a smaller layer. It goes back up only
 * after its own slow probing has found room for the whole big layer: measured 20 to over 46 seconds
 * after a dip of 4 seconds. Asking the server to stop the video and send it again makes it plan the
 * line anew, and the full layer was back within a second; the last frame stays on screen for the
 * third of a second in between. If the line is still weak that costs a short freeze, so on a weak
 * line of our own the tries get rare quickly. When only the sender's line is weak a try costs our
 * line nothing, and the server does not always notice that the big layer came back.
 */

const CHECK_EVERY_MS = 1_000
const FIRST_TRY_MS = 4_000
/** Waits after the first, second, ... try. */
const RETRY_MS = [10_000, 60_000, 300_000, 600_000]
const RETRY_SENDER_LINE_WEAK_MS = [6_000, 9_000, 14_000, 20_000]
/**
 * With both lines fine a smaller picture is what the sender sends (a lower quality picked while
 * sharing, a window made smaller, a slow computer), so after this many tries it is left alone.
 */
const TRIES_WITH_FINE_LINES = 4
/** How long a video must be back in full before the next drop counts as a new one. */
const HEALTHY_RESET_MS = 60_000
/** A dip shorter than this is not worth telling the viewer about. */
const NOTICE_AFTER_MS = 2_000

type Size = { width: number; height: number }

export type RemoteVideoPicture = {
  /** Size of the last picture that arrived. */
  received: Size | null
  /** The size LiveKit reports for the video. It follows the first pictures, which may be small. */
  published: Size | null
  /** The size of the tile in device pixels, as adaptive stream tells the server. */
  tile: Size | undefined
  /** The server stopped the video because the line cannot carry even the smallest layer. */
  paused: boolean
}

/** Whose line lowers the quality: the viewer's or the sender's. */
export type LoweredVideoCause = 'own' | 'sender'

export type RemoteVideo = {
  /** Stays the same while the same video is watched. */
  key: string
  /** How much each layer is scaled down from the full picture. */
  layerScales: (full: Size) => number[]
  readPicture: () => Promise<RemoteVideoPicture | null>
  isSenderLineWeak: () => boolean
  /** Asks the server to stop the video and send it again. */
  refresh: () => void
}

const longSide = (size: Size) => Math.max(size.width, size.height)

function largerSize(a: Size | null, b: Size | null): Size | null {
  return !a || (b && longSide(b) > longSide(a)) ? b : a
}

/** The layer the server picks for a tile: the smallest one at least as large, otherwise the full picture. */
export function wantedLayer(full: Size, scales: number[], tile: Size | undefined): Size {
  if (!tile) return full
  const scale = Math.max(1, ...scales.filter((value) => full.width / value >= tile.width && full.height / value >= tile.height))
  return { width: full.width / scale, height: full.height / scale }
}

/** The sender's browser may round a size, so a picture hardly smaller than wanted is fine. */
export function isPictureLowered(received: Size, wanted: Size): boolean {
  return longSide(received) < longSide(wanted) * 0.8
}

export function createRemoteVideoRecovery({ listVideos, isOwnLineWeak, onLoweredChange }: {
  /** The videos on screen that come in more than one layer. */
  listVideos: () => RemoteVideo[]
  isOwnLineWeak: () => boolean
  onLoweredChange: (lowered: Map<string, LoweredVideoCause>) => void
}) {
  type State = { full: Size | null; loweredSince: number | null; healthySince: number | null; tries: number; nextTryAt: number; triesWithFineLines: number }
  const states = new Map<string, State>()
  let lowered = new Map<string, LoweredVideoCause>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const check = async () => {
    const videos = listVideos()
    const pictures = await Promise.all(videos.map((video) => video.readPicture().catch(() => null)))
    if (stopped) return
    const now = Date.now()
    const ownLineWeak = isOwnLineWeak()
    const nextLowered = new Map<string, LoweredVideoCause>()

    videos.forEach((video, index) => {
      const picture = pictures[index]
      if (!picture) return
      const state = states.get(video.key) ?? { full: null, loweredSince: null, healthySince: null, tries: 0, nextTryAt: 0, triesWithFineLines: 0 }
      states.set(video.key, state)
      const received = picture.received
      state.full = largerSize(largerSize(state.full, picture.published), received)
      const isLowered = picture.paused || (
        received !== null && state.full !== null
        && isPictureLowered(received, wantedLayer(state.full, video.layerScales(state.full), picture.tile))
      )
      if (!isLowered) {
        state.loweredSince = null
        state.triesWithFineLines = 0
        state.healthySince ??= now
        if (now - state.healthySince >= HEALTHY_RESET_MS) state.tries = 0
        return
      }
      state.healthySince = null
      const cause = ownLineWeak ? 'own' : video.isSenderLineWeak() ? 'sender' : null
      if (state.loweredSince === null) {
        state.loweredSince = now
        // A drop that is the sender's costs our line nothing to try again.
        state.nextTryAt = cause === 'sender' ? now + FIRST_TRY_MS : Math.max(state.nextTryAt, now + FIRST_TRY_MS)
      }
      if (cause && now - state.loweredSince >= NOTICE_AFTER_MS) nextLowered.set(video.key, cause)
      if (now < state.nextTryAt) return
      if (cause) state.triesWithFineLines = 0
      else if (++state.triesWithFineLines > TRIES_WITH_FINE_LINES) return
      const waits = cause === 'sender' ? RETRY_SENDER_LINE_WEAK_MS : RETRY_MS
      state.nextTryAt = now + waits[Math.min(state.tries, waits.length - 1)]
      state.tries += 1
      video.refresh()
    })

    const keys = new Set(videos.map((video) => video.key))
    for (const key of states.keys()) if (!keys.has(key)) states.delete(key)
    const changed = nextLowered.size !== lowered.size
      || [...nextLowered].some(([key, value]) => lowered.get(key) !== value)
    lowered = nextLowered
    if (changed) onLoweredChange(new Map(lowered))
  }

  const schedule = () => {
    timer = setTimeout(() => {
      void check().finally(() => { if (!stopped) schedule() })
    }, CHECK_EVERY_MS)
  }
  schedule()

  return {
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      if (lowered.size > 0) onLoweredChange(new Map())
    },
  }
}
