import { playSharedCueStack, type CueTone } from './audioCues'
import { soundGain } from './soundVolumes'

const SOUND_KEY = 'voxpery-settings-sound-enabled'

export const MESSAGE_NOTIFICATION_TONES: readonly CueTone[] = [
  { from: 659.25, to: 587.33, durationSec: 0.075, peak: 0.026, type: 'sine', overtoneGain: 0.04, filterHz: 1800, q: 0.55 },
  { from: 783.99, to: 698.46, offsetSec: 0.085, durationSec: 0.09, peak: 0.023, type: 'sine', overtoneGain: 0.03, filterHz: 2000, q: 0.55 },
]

export function shouldPlayNotificationSound(status: string | undefined): boolean {
  if (localStorage.getItem(SOUND_KEY) === '0') return false
  return status !== 'dnd'
}

/** Plays in the shared AudioContext, which runs only while the sound does (sharedAudioContext.ts). */
export function playMessageNotificationSound(): void {
  playSharedCueStack(MESSAGE_NOTIFICATION_TONES, soundGain('message'))
}
