import { detectDesktopPlatform } from '../desktopPlatform'
import { isTauri } from '../secureStorage'
import type { AttachableLiveKitVideoTrack, VoxperyMediaStreamTrack } from './livekitVideoAttachment'

/**
 * A window outside Voxpery for a watched stream. The picture is not downloaded twice: the window
 * is empty and belongs to this page, which draws the stream it already receives in there.
 *
 * Browsers offer this as a picture-in-picture window, which always stays on top. The Windows and
 * macOS apps open a window of their own (`stream_window.rs`), whose pin can be turned off.
 */

interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>
}

const pictureInPicture = () => (window as Window & { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture

const CLOSED_EVENT = 'voxpery://stream-window-closed'
const PIN_KEY = 'voxpery-stream-window-pinned'
/** A first size; the user's own size is kept by the system or the desktop app. */
const SIZE = { width: 480, height: 270 }
const DESKTOP_WINDOW_CHECK_MS = 400

export interface StreamWindow {
  window: Window
  /** Whether "always on top" can be turned off. */
  canUnpin: boolean
  setPinned: (pinned: boolean) => void
  /** Closes the window; `returnToApp` also brings Voxpery to the front. */
  close: (returnToApp?: boolean) => void
}

function hasDesktopWindow(): boolean {
  return isTauri() && ['windows', 'macos'].includes(detectDesktopPlatform())
}

export function streamWindowSupported(): boolean {
  return isTauri() ? hasDesktopWindow() : typeof pictureInPicture()?.requestWindow === 'function'
}

export function streamWindowPinned(): boolean {
  try {
    return localStorage.getItem(PIN_KEY) !== '0'
  } catch {
    return true
  }
}

function savePinned(pinned: boolean) {
  try {
    localStorage.setItem(PIN_KEY, pinned ? '1' : '0')
  } catch {
    // The choice then lasts as long as the window.
  }
}

async function callDesktop(command: string, args: Record<string, unknown>) {
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke(command, args)
}

/** The desktop app hides its window instead of closing it, so the next stream uses the same one. */
let desktopWindow: Window | null = null

async function openDesktopWindow(title: string, onClosed: () => void): Promise<StreamWindow> {
  if (!desktopWindow || desktopWindow.closed) {
    desktopWindow = window.open('', 'voxpery-stream', `popup,width=${SIZE.width},height=${SIZE.height}`)
  }
  const opened = desktopWindow
  if (!opened) throw new Error('The stream window could not be opened')
  const { listen } = await import('@tauri-apps/api/event')
  let open = true
  const unlisten = await listen(CLOSED_EVENT, () => {
    if (!open) return
    open = false
    unlisten()
    onClosed()
  })
  try {
    await callDesktop('desktop_show_stream_window', { title, pinned: streamWindowPinned() })
  } catch (error) {
    unlisten()
    throw error
  }
  return {
    window: opened,
    canUnpin: true,
    setPinned: (pinned) => {
      savePinned(pinned)
      void callDesktop('desktop_pin_stream_window', { pinned }).catch(() => undefined)
    },
    close: (returnToApp = false) => {
      if (!open) return
      open = false
      unlisten()
      void callDesktop('desktop_hide_stream_window', { focusApp: returnToApp }).catch(() => undefined)
    },
  }
}

async function openBrowserWindow(title: string, onClosed: () => void): Promise<StreamWindow> {
  const opened = await pictureInPicture()!.requestWindow(SIZE)
  opened.document.title = title
  let open = true
  opened.addEventListener('pagehide', () => {
    if (!open) return
    open = false
    onClosed()
  }, { once: true })
  return {
    window: opened,
    canUnpin: false,
    setPinned: () => undefined,
    close: (returnToApp = false) => {
      if (!open) return
      open = false
      if (returnToApp) window.focus()
      opened.close()
    },
  }
}

/** Must be called from a click. `onClosed` runs only when the user closes the window themselves. */
export function openStreamWindow(title: string, onClosed: () => void): Promise<StreamWindow> {
  return hasDesktopWindow() ? openDesktopWindow(title, onClosed) : openBrowserWindow(title, onClosed)
}

/**
 * Calls `onDocument` with the window's document now and whenever it is replaced: the desktop
 * app's window starts with a document that the system can exchange while it is being opened.
 */
export function watchStreamWindowDocument(opened: Window, onDocument: (document: Document) => void): () => void {
  let current = opened.document
  onDocument(current)
  const timer = window.setInterval(() => {
    if (opened.closed || opened.document === current) return
    current = opened.document
    onDocument(current)
  }, DESKTOP_WINDOW_CHECK_MS)
  return () => window.clearInterval(timer)
}

/** What LiveKit asks of a place that shows a video (its `ElementInfo`). */
interface VideoPlace {
  element: object
  width: () => number
  height: () => number
  visible: boolean
  pictureInPicture: boolean
  visibilityChangedAt: number | undefined
  handleResize?: () => void
  handleVisibilityChanged?: () => void
  observe: () => void
  stopObserving: () => void
}

interface ObservingLiveKitVideoTrack extends AttachableLiveKitVideoTrack {
  observeElementInfo?: (place: VideoPlace) => void
  stopObservingElementInfo?: (place: VideoPlace) => void
}

/**
 * Tells LiveKit that the stream is on screen in `opened`, at that window's size. It measures only
 * videos of the page itself, and pauses them while the page is hidden, such as behind a game.
 */
export function keepStreamWindowVideoFlowing(mediaTrack: MediaStreamTrack, opened: Window): () => void {
  const track = (mediaTrack as VoxperyMediaStreamTrack).__voxpery_livekitVideoTrack as ObservingLiveKitVideoTrack | undefined
  if (!track?.observeElementInfo || !track.stopObservingElementInfo) return () => undefined
  const onResize = () => place.handleResize?.()
  const place: VideoPlace = {
    element: {},
    width: () => opened.innerWidth,
    height: () => opened.innerHeight,
    visible: true,
    pictureInPicture: true,
    visibilityChangedAt: undefined,
    observe: () => opened.addEventListener('resize', onResize),
    stopObserving: () => opened.removeEventListener('resize', onResize),
  }
  track.observeElementInfo(place)
  return () => track.stopObservingElementInfo?.(place)
}
