/** A departure the server reports this soon after the network came back is about the outage. */
export const DEPARTURE_AFTER_OUTAGE_MS = 30_000
/** How long the server may take to list the user again before the call counts as over. */
export const RETURN_TO_CALL_TIMEOUT_MS = 10_000

/**
 * What to do when the server says this user left the call they are in:
 * - `leave`: someone ended it (a moderator, a lost permission), so leave without a word.
 * - `wait`: LiveKit is still reconnecting and decides whether the call goes on.
 * - `return`: LiveKit is back after an outage, so tell the server that the user is still there.
 * - `lost`: the outage ended the call; leave and offer to join again.
 */
export type VoiceDepartureAnswer = 'leave' | 'wait' | 'return' | 'lost'

export function answerVoiceDeparture({ removedByModerator, roomState, outageEndedAt, returnedAt, now }: {
  removedByModerator: boolean
  roomState: string | null
  /** When LiveKit, the live connection or the server's messages last came back after an outage. */
  outageEndedAt: number
  /** When this client last told the server that it is still in the call. */
  returnedAt: number
  now: number
}): VoiceDepartureAnswer {
  if (removedByModerator) return 'leave'
  if (roomState === 'reconnecting' || roomState === 'signalReconnecting') return 'wait'
  if (roomState !== 'connected') return 'lost'
  if (now - outageEndedAt >= DEPARTURE_AFTER_OUTAGE_MS) return 'leave'
  // One return for each outage: a second departure is the server's last word.
  return outageEndedAt > returnedAt ? 'return' : 'lost'
}
