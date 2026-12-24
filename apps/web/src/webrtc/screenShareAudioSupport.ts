/**
 * Whether this browser engine can add sound to a screen share at all.
 *
 * - Firefox's `getDisplayMedia` captures no audio on any system.
 * - WebKit outside Chromium (Safari, and the macOS desktop app, which runs in WKWebView) gives a
 *   screen share no audio either. Chromium-based engines report the frozen `AppleWebKit/537.36`
 *   and a Chrome token; real WebKit reports `AppleWebKit/605` and later without one.
 *
 * Chromium engines (Chrome, Edge, Opera, Brave, the Windows and Linux desktop apps) can, though
 * what they offer depends on the system and on what is shared (a tab, a window, the screen).
 */
export function canShareScreenAudio(userAgent: string): boolean {
  if (/\bFirefox\/\d/.test(userAgent)) return false
  const webkit = /\bAppleWebKit\/(\d+)/.exec(userAgent)
  const chromium = /\b(Chrome|Chromium|CriOS|Edg|EdgA|OPR)\/\d/.test(userAgent)
  if (webkit && Number(webkit[1]) >= 600 && !chromium) return false
  return true
}

/**
 * Whether this browser can share the screen. Phones differ: Safari can from iOS 27, browsers on
 * Android cannot and leave `getDisplayMedia` out.
 */
export function screenShareSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
}

/** For this page's own engine. */
export function screenShareAudioSupported(): boolean {
  return typeof navigator === 'undefined' || canShareScreenAudio(navigator.userAgent)
}
