/**
 * A desktop app killed in a call (an installer replacing it, a crash, Task Manager) cannot tell
 * the server it left, so the server keeps the user in the channel until LiveKit notices the call
 * is gone, which takes up to a minute. The app remembers the call it is in and, started again
 * soon after, ends that call itself: the server closes a session no connection holds any more on
 * a `LeaveVoice` from any of the user's connections, and ignores it while another device's
 * connection holds the session.
 */

const STORAGE_KEY = 'voxpery-voice-call'
/** How often a running call refreshes what is remembered. */
export const VOICE_CALL_BEAT_MS = 30_000
/** A call last seen longer ago than this is no longer this app's to end. */
const ABANDONED_CALL_MAX_AGE_MS = 3 * 60_000

interface RememberedCall {
  userId: string
  channelId: string
  at: number
}

export function rememberVoiceCall(userId: string, channelId: string, now = Date.now()): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, channelId, at: now } satisfies RememberedCall))
  } catch {
    // Without storage a killed call stays until the server notices it is gone.
  }
}

export function forgetVoiceCall(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing was remembered without storage.
  }
}

/**
 * The channel of a recent call this user's app was in when it stopped without leaving, or null.
 * What was remembered is forgotten either way.
 */
export function takeAbandonedVoiceCall(userId: string, now = Date.now()): string | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const call = JSON.parse(raw) as Partial<RememberedCall> | null
    if (!call || call.userId !== userId || typeof call.channelId !== 'string' || typeof call.at !== 'number') return null
    const age = now - call.at
    return age >= 0 && age <= ABANDONED_CALL_MAX_AGE_MS ? call.channelId : null
  } catch {
    return null
  }
}
