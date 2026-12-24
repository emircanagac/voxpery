import { isServerConnectionError } from './connectionError'
import { t } from './i18n'
import { formatTimeoutUntil } from './timeouts'

export interface SendErrorDescription {
  message: string
  /** False when retrying cannot succeed yet (for example while timed out). */
  retryable: boolean
}

const CONNECTION_MESSAGE = t('Message not sent. Check your connection and try again.')

/** Turns a failed send's raw API error into a short, user-facing explanation. */
export function describeSendError(raw: string | null | undefined): SendErrorDescription {
  const text = (raw ?? '').trim()
  const timeout = text.match(/timed out until (\S+)/i)
  if (timeout) {
    const end = Date.parse(timeout[1])
    return {
      message: Number.isFinite(end)
        ? t('You are timed out until {{value}}.', { value: formatTimeoutUntil(new Date(end)) })
        : t('You are timed out in this server.'),
      retryable: false,
    }
  }
  if (!text || isServerConnectionError(text) || /failed to fetch|network|did not respond/i.test(text)) {
    return { message: CONNECTION_MESSAGE, retryable: true }
  }
  const blockedBy = text.match(/blocked by AutoMod rule: (.+)$/is)
  if (blockedBy) {
    return { message: t('Blocked by the server rule "{{name}}". Change the text and send it again.', { name: blockedBy[1].trim() }), retryable: false }
  }
  const coded = text.match(/^[A-Z_]+:(.+)$/s)
  return { message: (coded ? coded[1] : text).trim() || CONNECTION_MESSAGE, retryable: true }
}
