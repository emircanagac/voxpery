/** The app's own sounds: message alerts, and the voice channel's join, leave and mute cues. */
export type SoundKind = 'message' | 'voice'

const KEYS: Record<SoundKind, string> = {
  message: 'voxpery-settings-message-sound-volume',
  voice: 'voxpery-settings-voice-sound-volume',
}

/** The level the sounds were made at, so there is room to turn them up too. */
export const DEFAULT_SOUND_VOLUME = 50

/** 0 to 100, stored on this device. */
export function getSoundVolume(kind: SoundKind): number {
  try {
    const stored = localStorage.getItem(KEYS[kind])
    const volume = stored === null || stored.trim() === '' ? NaN : Number(stored)
    return Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : DEFAULT_SOUND_VOLUME
  } catch {
    return DEFAULT_SOUND_VOLUME
  }
}

export function setSoundVolume(kind: SoundKind, volume: number): void {
  try {
    localStorage.setItem(KEYS[kind], String(volume))
  } catch {
    // Without storage the choice lasts until the slider is left.
  }
}

/** How much louder or quieter than designed to play a sound. */
export function soundGain(kind: SoundKind): number {
  return getSoundVolume(kind) / DEFAULT_SOUND_VOLUME
}
