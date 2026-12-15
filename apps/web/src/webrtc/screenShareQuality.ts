import { t } from '../i18n'
import { preferredVideoCodec } from './hardwareVideoCodec'

/**
 * Screen share quality. A share starts in Auto: up to 1080p at 60 fps and 8 Mbps where the
 * graphics card encodes H.264, otherwise up to 1080p at 30 fps, since a software encoder cannot
 * keep 60 fps at 1080p next to a game. The sharer can pick a fixed quality from the stream tile
 * while sharing; the choice applies at once and is remembered on this device. Shares keep their
 * frame rate first and lower the resolution when the CPU or the upload cannot keep up.
 */

export type ScreenShareQuality = 'auto' | '1080p60' | '1080p30' | '720p60'
export type ScreenShareResolution = '720p' | '1080p'
export type ScreenShareFramerate = 30 | 60
export type ScreenShareDegradationPreference = 'maintain-resolution' | 'maintain-framerate'

export type ScreenShareProfile = {
  resolution: ScreenShareResolution
  framerate: ScreenShareFramerate
  bitrate: number
  contentHint: 'detail' | 'motion'
  degradationPreference: ScreenShareDegradationPreference
}

export const SCREEN_SHARE_QUALITY_KEY = 'voxpery-screen-share-quality'
/** The quality choice of the old share dialog (Presentation, Video, Gaming); no longer read. */
const LEGACY_SCREEN_SHARE_QUALITY_KEY = 'voxpery-settings-screen-share-quality'

export const SCREEN_SHARE_QUALITIES: readonly ScreenShareQuality[] = ['auto', '1080p60', '1080p30', '720p60']

export const SCREEN_SHARE_PRESET_PROFILE: Record<Exclude<ScreenShareQuality, 'auto'>, ScreenShareProfile> = {
  '1080p60': {
    resolution: '1080p',
    framerate: 60,
    bitrate: 8_000_000,
    contentHint: 'motion',
    degradationPreference: 'maintain-framerate',
  },
  '1080p30': {
    resolution: '1080p',
    framerate: 30,
    bitrate: 6_000_000,
    contentHint: 'motion',
    degradationPreference: 'maintain-framerate',
  },
  '720p60': {
    resolution: '720p',
    framerate: 60,
    bitrate: 5_000_000,
    contentHint: 'motion',
    degradationPreference: 'maintain-framerate',
  },
}

export function screenShareQualityLabel(quality: ScreenShareQuality): string {
  switch (quality) {
    case '1080p60': return '1080p 60'
    case '1080p30': return '1080p 30'
    case '720p60': return '720p 60'
    default: return t('Auto')
  }
}

export function normalizeScreenShareQuality(value: string | null | undefined): ScreenShareQuality {
  return SCREEN_SHARE_QUALITIES.find((quality) => quality === value) ?? 'auto'
}

export function readScreenShareQuality(): ScreenShareQuality {
  try {
    localStorage.removeItem(LEGACY_SCREEN_SHARE_QUALITY_KEY)
    return normalizeScreenShareQuality(localStorage.getItem(SCREEN_SHARE_QUALITY_KEY))
  } catch {
    return 'auto'
  }
}

export function storeScreenShareQuality(quality: ScreenShareQuality): void {
  try {
    if (quality === 'auto') localStorage.removeItem(SCREEN_SHARE_QUALITY_KEY)
    else localStorage.setItem(SCREEN_SHARE_QUALITY_KEY, quality)
  } catch {
    // Without storage the choice lasts for this share only.
  }
}

/** Whether a share started now would most likely be encoded by the graphics card. */
export function screenShareLikelyHardwareEncoded(): boolean {
  return preferredVideoCodec('screen') === 'h264'
}

export function resolveScreenShareProfileForMode(
  mode: ScreenShareQuality,
  hardwareEncoder: boolean,
): ScreenShareProfile {
  if (mode !== 'auto') return SCREEN_SHARE_PRESET_PROFILE[mode]
  return SCREEN_SHARE_PRESET_PROFILE[hardwareEncoder ? '1080p60' : '1080p30']
}

export function toScreenShareConstraintsForProfile(profile: ScreenShareProfile): MediaTrackConstraints {
  const base = { frameRate: { ideal: profile.framerate, max: profile.framerate } as MediaTrackConstraintSet['frameRate'] }
  switch (profile.resolution) {
    case '1080p':
      return { ...base, width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 } }
    case '720p':
    default:
      return { ...base, width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 } }
  }
}
