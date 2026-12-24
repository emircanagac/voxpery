import { isTauri } from './secureStorage'
import { useSocketStore } from './stores/socket'

/**
 * Leaving voice on purpose before the app goes away: quitting or restarting the desktop app and
 * installing an update. Without it nothing tells the server or LiveKit that the user left, and
 * others keep seeing them in the channel until the server's reconnect grace period ends.
 */

export const LEAVE_VOICE_FOR_EXIT_EVENT = 'voxpery-leave-voice-for-exit'
const DESKTOP_QUIT_REQUESTED_EVENT = 'voxpery://quit-requested'
/** The desktop app quits anyway after 1.5 s; the page answers before that. */
const LEAVE_TIMEOUT_MS = 1000

export type LeaveVoiceForExitDetail = {
  /** Work the exit waits for (up to the timeout), such as the LiveKit disconnect. */
  waitUntil: (work: Promise<unknown>) => void
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Waits until the realtime socket has handed its queued messages (the leave) to the network. */
export async function waitForSocketToSend(deadline: number): Promise<void> {
  const { socket } = useSocketStore.getState()
  while (socket && socket.readyState === WebSocket.OPEN && socket.bufferedAmount > 0 && Date.now() < deadline) {
    await delay(20)
  }
}

/** Leaves the voice channel, if any, and resolves once that has gone out or the timeout passed. */
export async function leaveVoiceBeforeExit(timeoutMs = LEAVE_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs
  const work: Promise<unknown>[] = []
  window.dispatchEvent(new CustomEvent<LeaveVoiceForExitDetail>(LEAVE_VOICE_FOR_EXIT_EVENT, {
    detail: { waitUntil: (item) => work.push(item) },
  }))
  if (work.length === 0) return
  await Promise.race([Promise.allSettled(work), delay(timeoutMs)])
  await waitForSocketToSend(deadline)
}

/** Desktop app: answers the shell's quit or restart request once voice is left and `lastStep` is done. */
export function listenForDesktopQuit(lastStep?: () => Promise<void>): () => void {
  if (!isTauri()) return () => {}
  let stopped = false
  let unlisten: (() => void) | null = null
  void import('@tauri-apps/api/event')
    .then(({ listen }) => listen(DESKTOP_QUIT_REQUESTED_EVENT, () => {
      void leaveVoiceBeforeExit()
        .catch(() => undefined)
        .then(() => lastStep?.())
        .catch(() => undefined)
        .then(() => import('@tauri-apps/api/core'))
        .then(({ invoke }) => invoke('desktop_ready_to_quit'))
        .catch(() => undefined)
    }))
    .then((stop) => {
      if (stopped) stop()
      else unlisten = stop
    })
    .catch(() => undefined)
  return () => {
    stopped = true
    unlisten?.()
  }
}
