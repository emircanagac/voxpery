import { t } from './i18n'

/** "6 days left", "3 hours left" or "40 minutes left"; the last minute counts as one. */
export function timeLeft(until: string, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((Date.parse(until) - now) / 60_000))
  if (minutes < 60) return minutes === 1 ? t('{{count}} minute left', { count: minutes }) : t('{{count}} minutes left', { count: minutes })
  // Whole hours and days, so a link made for 7 days starts at "7 days left".
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? t('{{count}} hour left', { count: hours }) : t('{{count}} hours left', { count: hours })
  const days = Math.round(hours / 24)
  return days === 1 ? t('{{count}} day left', { count: days }) : t('{{count}} days left', { count: days })
}
