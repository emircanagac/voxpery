/**
 * Follows the screen shares the user chose to watch until their picture arrives. A subscription can
 * get stuck (its first packets are lost, or the media server never answers it), and nothing in
 * LiveKit asks again. The watchdog renews such a subscription once by itself, then reports the
 * stream as stalled so the viewer can see what happened and try again without leaving voice.
 */

/** How long a watched stream may take for its picture before the subscription is renewed. */
export const SCREEN_PICTURE_TIMEOUT_MS = 8000
/** How long the renewed subscription may take before the viewer is told. */
export const SCREEN_RENEWED_PICTURE_TIMEOUT_MS = 6000

/**
 * `playing`: the picture arrives. `waiting`: it should arrive but does not. `paused`: Voxpery itself
 * is not asking for it now (hidden page, tile not on screen, reconnecting), so the wait starts over.
 */
export type RemoteScreenPicture = 'playing' | 'waiting' | 'paused'

export function createRemoteScreenWatchdog({ readPicture, renew, onStalledChange }: {
  readPicture: (peerId: string) => RemoteScreenPicture
  /** Drops the subscription and asks for it again. */
  renew: (peerId: string) => void
  onStalledChange: (stalledPeerIds: Set<string>) => void
}) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const stalled = new Set<string>()

  const setStalled = (peerId: string, value: boolean) => {
    if (stalled.has(peerId) === value) return
    if (value) stalled.add(peerId)
    else stalled.delete(peerId)
    onStalledChange(new Set(stalled))
  }

  const wait = (peerId: string, renewed: boolean) => {
    clearTimeout(timers.get(peerId))
    timers.set(peerId, setTimeout(() => {
      timers.delete(peerId)
      const picture = readPicture(peerId)
      if (picture === 'playing') return
      if (picture === 'paused') {
        wait(peerId, renewed)
      } else if (renewed) {
        setStalled(peerId, true)
      } else {
        renew(peerId)
        wait(peerId, true)
      }
    }, renewed ? SCREEN_RENEWED_PICTURE_TIMEOUT_MS : SCREEN_PICTURE_TIMEOUT_MS))
  }

  const stop = (peerId: string) => {
    clearTimeout(timers.get(peerId))
    timers.delete(peerId)
    setStalled(peerId, false)
  }

  return {
    /** Starts following a stream; does nothing while it is followed, stalled or already playing. */
    watch(peerId: string) {
      if (timers.has(peerId) || stalled.has(peerId) || readPicture(peerId) === 'playing') return
      wait(peerId, false)
    },
    /** The viewer asked to try again. */
    retry(peerId: string) {
      stop(peerId)
      renew(peerId)
      wait(peerId, false)
    },
    /** The picture arrived, or the stream is not watched any more. */
    stop,
    stopAll() {
      for (const peerId of new Set([...timers.keys(), ...stalled])) stop(peerId)
    },
  }
}

export type RemoteScreenWatchdog = ReturnType<typeof createRemoteScreenWatchdog>
