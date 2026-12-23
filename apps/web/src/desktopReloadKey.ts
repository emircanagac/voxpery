import { isTauri } from './secureStorage'

export function isBrowserReloadKey(event: KeyboardEvent): boolean {
  return event.key === 'F5' || event.code === 'F5'
}

/**
 * Desktop: the webview reloads the page on F5 like a browser, which ends the call, the stream and
 * the message being written. The key stays free for the user's own shortcuts, and Ctrl+R still
 * reloads. Development builds keep F5.
 */
export function installDesktopReloadKeyGuard(target: Window = window, development = import.meta.env.DEV): () => void {
  if (!isTauri() || development) return () => {}
  const keepPage = (event: KeyboardEvent) => {
    if (isBrowserReloadKey(event)) event.preventDefault()
  }
  // Capture phase, so handlers that stop propagation do not skip it.
  target.addEventListener('keydown', keepPage, true)
  return () => target.removeEventListener('keydown', keepPage, true)
}
