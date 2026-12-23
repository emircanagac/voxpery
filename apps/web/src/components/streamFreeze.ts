/** A stream at or above this rate shows something that moves all the time, such as a game. */
const MOVING_FPS = 15
/** It has to move this long without a break: scrolling a document is not enough. */
const MOVING_MS = 10_000
/** After it stops, this long is enough to know that only repeated pictures arrive. */
const STILL_MS = 4000
const RATE_WINDOW_MS = 2000

/**
 * Notices a shared window that was minimized. Windows keeps its size and repeats its last picture
 * once a second, exactly like a window whose content stands still (measured with Chromium), so the
 * size of the frames says nothing. What tells them apart is a game's constant motion that ends at
 * once. No frame at all is a connection problem, which is not reported here.
 *
 * Give it the number of frames so far about twice a second; it answers whether the stream is frozen.
 */
export function createStreamFreezeDetector(): (now: number, frames: number | null) => boolean {
  let samples: Array<{ at: number; frames: number }> = []
  let movingSince: number | null = null
  let stoppedAt: number | null = null
  let frozen = false

  /** Frames in the last `ms`, or null while the samples do not reach back that far. */
  const framesWithin = (ms: number): { count: number; seconds: number } | null => {
    const last = samples[samples.length - 1]
    const first = samples.filter((sample) => last.at - sample.at >= ms).pop()
    return first ? { count: last.frames - first.frames, seconds: (last.at - first.at) / 1000 } : null
  }

  return (now, frames) => {
    if (frames === null || frames < (samples[samples.length - 1]?.frames ?? 0)) {
      samples = []
      movingSince = stoppedAt = null
      frozen = false
      return false
    }
    samples = [...samples.filter((sample) => now - sample.at <= STILL_MS * 2), { at: now, frames }]
    const recent = framesWithin(RATE_WINDOW_MS)
    if (!recent) return frozen

    const fps = recent.count / recent.seconds
    if (fps >= MOVING_FPS) {
      movingSince ??= now
      stoppedAt = null
      frozen = false
      return false
    }
    if (frozen) {
      frozen = fps <= 3
      return frozen
    }
    if (movingSince !== null) {
      stoppedAt = now - movingSince >= MOVING_MS ? now : null
      movingSince = null
    }
    if (stoppedAt === null) return false
    const still = framesWithin(STILL_MS)
    if (still && still.count >= 2 && still.count / still.seconds <= 1.5) {
      frozen = true
      stoppedAt = null
    } else if (now - stoppedAt > STILL_MS * 2) {
      stoppedAt = null
    }
    return frozen
  }
}
