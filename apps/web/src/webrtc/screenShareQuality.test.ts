import { afterEach, describe, expect, it } from 'vitest'
import {
  normalizeScreenShareQuality,
  readScreenShareQuality,
  resolveScreenShareProfileForMode,
  SCREEN_SHARE_PRESET_PROFILE,
  SCREEN_SHARE_QUALITIES,
  SCREEN_SHARE_QUALITY_KEY,
  storeScreenShareQuality,
  toScreenShareConstraintsForProfile,
} from './screenShareQuality'

afterEach(() => localStorage.clear())

describe('screen share quality', () => {
  it('keeps the four menu choices and treats old and unknown values as auto', () => {
    for (const quality of SCREEN_SHARE_QUALITIES) expect(normalizeScreenShareQuality(quality)).toBe(quality)
    for (const legacy of ['presentation', 'video', 'gaming', 'manual', 'unknown', null, undefined]) {
      expect(normalizeScreenShareQuality(legacy)).toBe('auto')
    }
  })

  it('starts in auto: 1080p 60 on a hardware encoder, 1080p 30 on a software one', () => {
    expect(resolveScreenShareProfileForMode('auto', true)).toEqual({
      resolution: '1080p',
      framerate: 60,
      bitrate: 8_000_000,
      contentHint: 'motion',
      degradationPreference: 'maintain-framerate',
    })
    expect(resolveScreenShareProfileForMode('auto', false)).toMatchObject({ resolution: '1080p', framerate: 30 })
  })

  it('uses a picked quality on any encoder, within 8 Mbps, keeping the frame rate first', () => {
    expect(resolveScreenShareProfileForMode('1080p60', false)).toMatchObject({ resolution: '1080p', framerate: 60 })
    expect(resolveScreenShareProfileForMode('1080p30', true)).toMatchObject({ resolution: '1080p', framerate: 30 })
    expect(resolveScreenShareProfileForMode('720p60', true)).toMatchObject({ resolution: '720p', framerate: 60 })
    for (const profile of Object.values(SCREEN_SHARE_PRESET_PROFILE)) {
      expect(profile.bitrate).toBeLessThanOrEqual(8_000_000)
      expect(profile.degradationPreference).toBe('maintain-framerate')
    }
  })

  it('caps the capture at the picked size and frame rate', () => {
    expect(toScreenShareConstraintsForProfile(SCREEN_SHARE_PRESET_PROFILE['1080p60'])).toEqual({
      width: { ideal: 1920, max: 1920 },
      height: { ideal: 1080, max: 1080 },
      frameRate: { ideal: 60, max: 60 },
    })
    expect(toScreenShareConstraintsForProfile(SCREEN_SHARE_PRESET_PROFILE['720p60'])).toEqual({
      width: { ideal: 1280, max: 1280 },
      height: { ideal: 720, max: 720 },
      frameRate: { ideal: 60, max: 60 },
    })
  })

  it('remembers a picked quality, forgets auto and deletes the old dialog setting', () => {
    localStorage.setItem('voxpery-settings-screen-share-quality', 'gaming')
    expect(readScreenShareQuality()).toBe('auto')
    expect(localStorage.getItem('voxpery-settings-screen-share-quality')).toBeNull()

    storeScreenShareQuality('720p60')
    expect(readScreenShareQuality()).toBe('720p60')
    storeScreenShareQuality('auto')
    expect(localStorage.getItem(SCREEN_SHARE_QUALITY_KEY)).toBeNull()
    expect(readScreenShareQuality()).toBe('auto')
  })
})
