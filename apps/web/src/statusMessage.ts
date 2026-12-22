import type { StatusMessage } from './types'
import { useTimeoutExpiryRerender } from './timeouts'

export const MAX_STATUS_MESSAGE_CHARS = 80
/** The server refuses anything shorter. */
const MIN_DURATION_SECS = 60

export type StatusMessageDuration = 'keep' | '30m' | '4h' | 'today' | 'none'

/** The text to show, or `null` without a message or once it has ended. */
export function statusMessageText(message: StatusMessage | null | undefined, now = Date.now()): string | null {
  if (!message?.text) return null
  return message.expires_at && Date.parse(message.expires_at) <= now ? null : message.text
}

/** Like `statusMessageText`; also draws the component again when the message ends. */
export function useStatusMessageText(message: StatusMessage | null | undefined): string | null {
  useTimeoutExpiryRerender(message?.expires_at)
  return statusMessageText(message)
}

/** Seconds a message stays, or `undefined` for no end. `today` ends at the user's own midnight. */
export function statusMessageDurationSecs(
  duration: StatusMessageDuration,
  current: StatusMessage | null | undefined,
  now = new Date(),
): number | undefined {
  if (duration === '30m') return 30 * 60
  if (duration === '4h') return 4 * 60 * 60
  let end: number
  if (duration === 'today') end = new Date(now).setHours(24, 0, 0, 0)
  else if (duration === 'keep' && current?.expires_at) end = Date.parse(current.expires_at)
  else return undefined
  return Math.max(MIN_DURATION_SECS, Math.round((end - now.getTime()) / 1000))
}
