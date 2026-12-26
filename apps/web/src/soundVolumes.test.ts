import { beforeEach, describe, expect, it } from 'vitest'
import { getSoundVolume, setSoundVolume, soundGain } from './soundVolumes'

describe('sound volumes', () => {
  beforeEach(() => localStorage.clear())

  it('plays the sounds as designed until a level is chosen', () => {
    expect(soundGain('message')).toBe(1)
    expect(soundGain('voice')).toBe(1)
  })

  it('keeps the two levels apart and reads them back', () => {
    setSoundVolume('message', 100)
    setSoundVolume('voice', 0)
    expect(soundGain('message')).toBe(2)
    expect(soundGain('voice')).toBe(0)
  })

  it('ignores a stored value that is not a level', () => {
    localStorage.setItem('voxpery-settings-message-sound-volume', 'loud')
    localStorage.setItem('voxpery-settings-voice-sound-volume', '900')
    expect(getSoundVolume('message')).toBe(50)
    expect(getSoundVolume('voice')).toBe(100)
  })
})
