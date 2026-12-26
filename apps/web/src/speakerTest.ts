import { cueStackDuration, playCueStack, type CueTone } from './audioCues'
import { holdSharedAudioContextFor } from './sharedAudioContext'
import { applyPreferredAudioOutputDevice } from './voiceDevices'

/** Three rising notes, about as loud as a person talking. */
const TEST_TONES: readonly CueTone[] = [
  { from: 392, durationSec: 0.22, peak: 0.16, type: 'triangle', overtoneGain: 0.06, filterHz: 2000 },
  { from: 523.25, offsetSec: 0.24, durationSec: 0.22, peak: 0.16, type: 'triangle', overtoneGain: 0.06, filterHz: 2200 },
  { from: 659.25, offsetSec: 0.48, durationSec: 0.42, peak: 0.16, type: 'sine', overtoneGain: 0.06, filterHz: 2600 },
]

/**
 * Plays a short sound the way voices are heard: from the chosen speaker, or the default one where
 * the browser cannot choose, at the speaker volume. Resolves when it is over.
 */
export async function playSpeakerTestSound(volumePercent: number): Promise<void> {
  const seconds = cueStackDuration(TEST_TONES) + 0.2
  const context = holdSharedAudioContextFor(seconds + 1)
  if (!context) return
  const output = context.createMediaStreamDestination()
  const audio = new Audio()
  audio.srcObject = output.stream
  audio.volume = Math.min(1, Math.max(0, volumePercent / 100))
  try {
    await applyPreferredAudioOutputDevice(audio)
    await audio.play()
    playCueStack(context, TEST_TONES, 1, output)
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
  } finally {
    audio.pause()
    audio.srcObject = null
  }
}
