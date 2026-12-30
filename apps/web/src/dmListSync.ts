import { dmApi, type DmChannel } from './api'
import type { AuthToken } from './api/contracts'

/**
 * The conversation list is read whole from the server, while opening, hiding or leaving a
 * conversation changes it here at once. A list read before such a change arrives without it, so
 * using it would take the conversation just opened off the screen again.
 */
let changes = 0
const MAX_READS = 3

/** Tells that the list changed here: call it whenever a conversation is added to or taken out of it. */
export function noteDmListChange(): void {
  changes += 1
}

/**
 * Reads the conversation list together with `others` (what the caller loads next to it) and reads
 * the list again when it changed here meanwhile. Use the result at once.
 */
export async function loadDmList<T>(token: AuthToken, others: Promise<T>): Promise<[DmChannel[], T]> {
  for (let read = 1; ; read += 1) {
    const before = changes
    const result = await Promise.all([dmApi.listChannels(token), others])
    if (changes === before || read === MAX_READS) return result
  }
}
