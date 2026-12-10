/**
 * The one AudioContext of the page: the microphone chain, the speaking detectors, received audio
 * playback on the web, the voice cues and message notifications all run in it.
 *
 * Every running AudioContext keeps an audio output stream and rendering thread busy even when it
 * plays silence, so it runs only while something holds it: a voice call for as long as it lasts,
 * a cue or a notification for as long as it sounds. Shortly after the last hold is released it is
 * suspended, so an idle page and a call where nobody speaks pay for one context at most.
 */

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext }

export const VOICE_AUDIO_SAMPLE_RATE = 48_000

/** How long the context keeps running after its last hold ends, so back-to-back sounds do not suspend and resume it. */
const SUSPEND_DELAY_MS = 1500
/** Time added to a short sound's duration before it lets go of the context. */
const SOUND_TAIL_MS = 250

let context: AudioContext | null = null
let holds = 0
let suspendTimer: ReturnType<typeof setTimeout> | null = null

export function getPreferredVoiceAudioContextOptions(): AudioContextOptions {
  return { sampleRate: VOICE_AUDIO_SAMPLE_RATE }
}

function createContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AudioCtor = window.AudioContext || (window as AudioWindow).webkitAudioContext
  if (!AudioCtor) return null
  try {
    return new AudioCtor(getPreferredVoiceAudioContextOptions())
  } catch {
    try {
      return new AudioCtor()
    } catch {
      return null
    }
  }
}

function cancelSuspend(): void {
  if (suspendTimer == null) return
  clearTimeout(suspendTimer)
  suspendTimer = null
}

function scheduleSuspend(): void {
  cancelSuspend()
  suspendTimer = setTimeout(() => {
    suspendTimer = null
    if (holds > 0 || !context || context.state !== 'running') return
    void context.suspend().catch(() => {})
  }, SUSPEND_DELAY_MS)
}

/**
 * The shared context, created on first use. It may be suspended: code that needs it to run holds
 * it, and code that only reads it while it runs (diagnostics) does not.
 */
export function getSharedAudioContext(): AudioContext | null {
  if (!context || context.state === 'closed') {
    const created = createContext()
    context = created
    if (created) {
      // A context that starts running (autoplay allowed it) or is resumed by code that does not
      // hold it, such as a join's own resume, is suspended again unless something holds it.
      created.addEventListener?.('statechange', () => {
        if (context === created && created.state === 'running' && holds === 0) scheduleSuspend()
      })
      if (holds === 0) scheduleSuspend()
    }
  }
  return context
}

/** Keeps the shared context running until `release` is called; releasing twice is harmless. */
export function holdSharedAudioContext(): { context: AudioContext | null; release: () => void } {
  const ctx = getSharedAudioContext()
  if (!ctx) return { context: null, release: () => {} }
  holds += 1
  cancelSuspend()
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  let released = false
  return {
    context: ctx,
    release: () => {
      if (released) return
      released = true
      holds = Math.max(0, holds - 1)
      if (holds === 0) scheduleSuspend()
    },
  }
}

/** Runs the shared context for a short sound lasting `durationSec` and returns it to play in. */
export function holdSharedAudioContextFor(durationSec: number): AudioContext | null {
  const { context: ctx, release } = holdSharedAudioContext()
  if (!ctx) return null
  setTimeout(release, Math.max(0, Math.ceil(durationSec * 1000)) + SOUND_TAIL_MS)
  return ctx
}

/** For tests: forgets the context and every hold. */
export function resetSharedAudioContextForTests(): void {
  cancelSuspend()
  context = null
  holds = 0
}
