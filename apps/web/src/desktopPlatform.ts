/** Systems with a desktop app download. */
export type DesktopPlatform = 'windows' | 'macos' | 'linux'

export const DESKTOP_PLATFORM_LABELS: Record<DesktopPlatform, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
}

/** The computer's system, or 'unknown' on phones and tablets (an iPad reports itself as a Mac with touch). */
export function detectDesktopPlatform(): DesktopPlatform | 'unknown' {
  const userAgent = navigator.userAgent.toLowerCase()
  const platform = (navigator.platform || '').toLowerCase()

  if (/android|iphone|ipad|ipod/.test(userAgent) || (platform.includes('mac') && navigator.maxTouchPoints > 1)) return 'unknown'

  if (userAgent.includes('win') || platform.includes('win')) return 'windows'
  if (userAgent.includes('mac') || platform.includes('mac') || userAgent.includes('darwin')) return 'macos'
  if (userAgent.includes('linux') || platform.includes('linux')) return 'linux'
  return 'unknown'
}
