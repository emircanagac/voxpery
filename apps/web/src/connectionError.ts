import { t } from './i18n'

export const SERVER_UNREACHABLE_MESSAGE = t('Could not reach the server. Check your connection and try again.')
export const SERVER_TIMEOUT_MESSAGE = t('The server did not respond in time. Check the connection and try again.')

/**
 * The server could not be reached or did not answer. Its message is ready to be shown to the user;
 * the technical reason stays in `cause` and the console.
 */
export class ServerConnectionError extends Error {}

/** Takes the error itself, or its message where only that was kept. */
export function isServerConnectionError(error: unknown): boolean {
  if (error instanceof ServerConnectionError) return true
  const message = error instanceof Error ? error.message : error
  return typeof message === 'string' && (
    message === SERVER_UNREACHABLE_MESSAGE
    || message === SERVER_TIMEOUT_MESSAGE
    || message.startsWith('CONNECTION_ERROR:')
  )
}
