import type { SignedInDevice } from './api/contracts'
import { formatDate, formatTimeAgo } from './dateFormat'
import { t } from './i18n'

const BROWSERS: Record<string, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  opera: 'Opera',
  safari: 'Safari',
  samsung: 'Samsung Internet',
}

const PLATFORMS: Record<string, string> = {
  android: 'Android',
  chromeos: 'ChromeOS',
  ipad: 'iPad',
  iphone: 'iPhone',
  linux: 'Linux',
  macos: 'Mac',
  windows: 'Windows',
}

/** "Chrome on Windows" or "Voxpery app on Mac"; a name the browser does not give is left out. */
export function deviceName({ client, platform }: Pick<SignedInDevice, 'client' | 'platform'>): string {
  const program = client === 'app' ? t('Voxpery app') : BROWSERS[client] ?? t('Unknown browser')
  const system = PLATFORMS[platform]
  return system ? t('{{program}} on {{system}}', { program, system }) : program
}

/** "Active now", "Active 2 hours ago", "Active yesterday" or "Active on Dec 20, 2026". */
export function lastActive({ active, last_used_at }: Pick<SignedInDevice, 'active' | 'last_used_at'>, now = Date.now()): string {
  if (active) return t('Active now')
  const ago = formatTimeAgo(last_used_at, now)
  return ago ? t('Active {{when}}', { when: ago }) : t('Active on {{date}}', { date: formatDate(last_used_at) })
}
