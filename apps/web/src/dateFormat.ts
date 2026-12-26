import { getLocaleTag, t } from './i18n'
// Dates and times follow the interface language, not the browser's locale, so they read the same
// everywhere ("Aug 8, 2026 06:09 PM" in English, like message timestamps in chat).
const DATE_FORMAT = new Intl.DateTimeFormat(getLocaleTag(), { month: 'short', day: 'numeric', year: 'numeric' })
const TIME_FORMAT = new Intl.DateTimeFormat(getLocaleTag(), { hour: '2-digit', minute: '2-digit' })

function toValidDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** "Aug 8, 2026", or an empty string for an invalid date. */
export function formatDate(value: Date | string | number): string {
  const date = toValidDate(value)
  return date ? DATE_FORMAT.format(date) : ''
}

/** "Aug 8, 2026 06:09 PM", or an empty string for an invalid date. */
export function formatDateTime(value: Date | string | number): string {
  const date = toValidDate(value)
  return date ? `${DATE_FORMAT.format(date)} ${TIME_FORMAT.format(date)}` : ''
}

/** "06:09 PM", or an empty string for an invalid date. */
export function formatTime(value: Date | string | number): string {
  const date = toValidDate(value)
  return date ? TIME_FORMAT.format(date) : ''
}

/** "Today", "Yesterday" or "8 August 2026", for a heading over the things of one day. */
export function formatDay(value: Date | string | number): string {
  const date = toValidDate(value)
  if (!date) return ''
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return t('Today')
  if (date.toDateString() === yesterday.toDateString()) return t('Yesterday')
  return date.toLocaleDateString(getLocaleTag(), { day: 'numeric', month: 'long', year: 'numeric' })
}
