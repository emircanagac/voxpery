import { shouldUseLightweightMobileVoicePipeline } from './mobileVoicePipeline'

export const REMOTE_PLAYBACK_VOLUME_STORAGE_KEY = 'voxpery-voice-peer-volume'
export const REMOTE_SCREEN_PREVIOUS_VOLUME_STORAGE_KEY = 'voxpery-screen-peer-previous-volume'
export const REMOTE_VOICE_PREVIOUS_VOLUME_STORAGE_KEY = 'voxpery-voice-peer-previous-volume'
export const REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT = 'voxpery-voice-peer-volume-changed'
export const DEFAULT_REMOTE_PLAYBACK_VOLUME = 100
export const MAX_REMOTE_VOICE_PLAYBACK_VOLUME = 200
export const MAX_REMOTE_SCREEN_PLAYBACK_VOLUME = 100

/** Set when an amplified voice stayed silent on this device (ActiveCallBar), until the app starts again. */
let voiceBoostFailed = false

export function reportVoiceBoostFailed() {
  if (voiceBoostFailed) return
  voiceBoostFailed = true
  window.dispatchEvent(new CustomEvent(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT))
}

export function resetVoiceBoostForTests() {
  voiceBoostFailed = false
}

/**
 * How loud a person's voice can be played here. Above 100 % it goes through Web Audio, which phones
 * leave out for the sake of smooth playback. A louder saved value counts as this limit and stays saved.
 */
export function remoteVoiceVolumeLimit(): number {
  return voiceBoostFailed || shouldUseLightweightMobileVoicePipeline()
    ? DEFAULT_REMOTE_PLAYBACK_VOLUME
    : MAX_REMOTE_VOICE_PLAYBACK_VOLUME
}

export type RemotePlaybackVolumeKind = 'voice' | 'screen'

/** Blocked people the user chose to hear on this device all the same. */
const HEARD_THOUGH_BLOCKED_STORAGE_KEY = 'voxpery-voice-heard-though-blocked'
let blockedVoices: ReadonlySet<string> = new Set()

function heardThoughBlocked(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(HEARD_THOUGH_BLOCKED_STORAGE_KEY) ?? '[]')
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

function setHeardThoughBlocked(ids: string[]) {
  if (ids.length === 0) localStorage.removeItem(HEARD_THOUGH_BLOCKED_STORAGE_KEY)
  else localStorage.setItem(HEARD_THOUGH_BLOCKED_STORAGE_KEY, JSON.stringify(ids))
}

/** People whose voice starts muted here. Their own level stays saved for when the block ends. */
export function setBlockedVoices(ids: ReadonlySet<string>) {
  blockedVoices = ids
  const heard = heardThoughBlocked()
  if (heard.some((id) => !ids.has(id))) setHeardThoughBlocked(heard.filter((id) => ids.has(id)))
  window.dispatchEvent(new CustomEvent(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT))
}

function isSilencedByBlock(userId: string): boolean {
  return blockedVoices.has(userId) && !heardThoughBlocked().includes(userId)
}

export function remotePlaybackVolumeKey(kind: RemotePlaybackVolumeKind, userId: string): string {
  return `${kind}:${userId}`
}

export function normalizeRemotePlaybackVolume(
  value: unknown,
  fallback = DEFAULT_REMOTE_PLAYBACK_VOLUME,
  maximum = MAX_REMOTE_SCREEN_PLAYBACK_VOLUME,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(maximum, Math.max(0, Math.round(value)))
}

export function normalizeRemoteVoicePlaybackVolume(
  value: unknown,
  fallback = DEFAULT_REMOTE_PLAYBACK_VOLUME,
): number {
  return normalizeRemotePlaybackVolume(value, fallback, MAX_REMOTE_VOICE_PLAYBACK_VOLUME)
}

export function normalizeRemoteScreenPlaybackVolume(
  value: unknown,
  fallback = DEFAULT_REMOTE_PLAYBACK_VOLUME,
): number {
  return normalizeRemotePlaybackVolume(value, fallback, MAX_REMOTE_SCREEN_PLAYBACK_VOLUME)
}

function normalizeStoredVolume(key: string, value: number): [string, number] {
  if (key.startsWith('screen:')) return [key, normalizeRemoteScreenPlaybackVolume(value)]
  if (key.startsWith('voice:')) return [key, normalizeRemoteVoicePlaybackVolume(value)]
  return [remotePlaybackVolumeKey('voice', key), normalizeRemoteVoicePlaybackVolume(value)]
}

export function parseRemotePlaybackVolumes(raw: string | null): Record<string, number> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}

    const volumes: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue
      const [normalizedKey, normalizedValue] = normalizeStoredVolume(key, value)
      volumes[normalizedKey] = normalizedValue
    }
    return volumes
  } catch {
    return {}
  }
}

export function readRemotePlaybackVolumes(storage: Storage = localStorage): Record<string, number> {
  const raw = storage.getItem(REMOTE_PLAYBACK_VOLUME_STORAGE_KEY)
  const volumes = parseRemotePlaybackVolumes(raw)
  if (raw && raw !== JSON.stringify(volumes)) {
    storage.setItem(REMOTE_PLAYBACK_VOLUME_STORAGE_KEY, JSON.stringify(volumes))
  }
  return volumes
}

export function writeRemotePlaybackVolumes(
  volumes: Record<string, number>,
  storage: Storage = localStorage,
): Record<string, number> {
  const normalized = Object.fromEntries(
    Object.entries(volumes).map(([key, value]) => normalizeStoredVolume(key, value)),
  )
  storage.setItem(REMOTE_PLAYBACK_VOLUME_STORAGE_KEY, JSON.stringify(normalized))
  return normalized
}

export function getRemotePlaybackVolume(
  volumes: Record<string, number>,
  kind: RemotePlaybackVolumeKind,
  userId: string,
): number {
  if (kind === 'voice' && isSilencedByBlock(userId)) return 0
  const value = volumes[remotePlaybackVolumeKey(kind, userId)]
  return kind === 'voice'
    ? Math.min(normalizeRemoteVoicePlaybackVolume(value), remoteVoiceVolumeLimit())
    : normalizeRemoteScreenPlaybackVolume(value)
}

function parsePreviousScreenVolumes(raw: string | null): Record<string, number> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).flatMap(([userId, value]) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return []
      const normalized = normalizeRemoteScreenPlaybackVolume(value)
      return normalized > 0 ? [[userId, normalized]] : []
    }))
  } catch {
    return {}
  }
}

export function readPreviousScreenPlaybackVolume(
  userId: string,
  storage: Storage = localStorage,
): number {
  const volumes = parsePreviousScreenVolumes(storage.getItem(REMOTE_SCREEN_PREVIOUS_VOLUME_STORAGE_KEY))
  const saved = volumes[userId]
  if (saved !== undefined) return saved

  const legacyKey = `${remotePlaybackVolumeKey('screen', userId)}_prev`
  const legacyValue = Number(storage.getItem(legacyKey))
  storage.removeItem(legacyKey)
  if (!Number.isFinite(legacyValue) || legacyValue <= 0) return DEFAULT_REMOTE_PLAYBACK_VOLUME

  const normalized = normalizeRemoteScreenPlaybackVolume(legacyValue)
  writePreviousScreenPlaybackVolume(userId, normalized, storage)
  return normalized
}

export function writePreviousScreenPlaybackVolume(
  userId: string,
  volume: number,
  storage: Storage = localStorage,
): number {
  const normalized = normalizeRemoteScreenPlaybackVolume(volume)
  if (normalized <= 0) return DEFAULT_REMOTE_PLAYBACK_VOLUME
  const volumes = parsePreviousScreenVolumes(storage.getItem(REMOTE_SCREEN_PREVIOUS_VOLUME_STORAGE_KEY))
  volumes[userId] = normalized
  storage.setItem(REMOTE_SCREEN_PREVIOUS_VOLUME_STORAGE_KEY, JSON.stringify(volumes))
  return normalized
}

/** Saves how loud a person's voice is here and tells the running call. */
export function saveVoiceVolume(userId: string, volume: number) {
  const next = normalizeRemoteVoicePlaybackVolume(volume)
  const volumes = readRemotePlaybackVolumes()
  const key = remotePlaybackVolumeKey('voice', userId)
  const current = normalizeRemoteVoicePlaybackVolume(volumes[key])
  if (blockedVoices.has(userId)) {
    const others = heardThoughBlocked().filter((id) => id !== userId)
    setHeardThoughBlocked(next > 0 ? [...others, userId] : others)
  }
  if (next === 0 && current > 0) {
    const previous = parseRemotePlaybackVolumes(localStorage.getItem(REMOTE_VOICE_PREVIOUS_VOLUME_STORAGE_KEY))
    localStorage.setItem(REMOTE_VOICE_PREVIOUS_VOLUME_STORAGE_KEY, JSON.stringify({ ...previous, [key]: current }))
  }
  writeRemotePlaybackVolumes({ ...volumes, [key]: next })
  window.dispatchEvent(new CustomEvent(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT))
}

/** Silences a person for this device only; undoing it brings the level they had back. */
export function setVoiceMutedForMe(userId: string, muted: boolean) {
  if (!muted && isSilencedByBlock(userId)) {
    const saved = normalizeRemoteVoicePlaybackVolume(readRemotePlaybackVolumes()[remotePlaybackVolumeKey('voice', userId)])
    if (saved > 0) return saveVoiceVolume(userId, saved)
  }
  const previous = parseRemotePlaybackVolumes(localStorage.getItem(REMOTE_VOICE_PREVIOUS_VOLUME_STORAGE_KEY))
  saveVoiceVolume(userId, muted ? 0 : previous[remotePlaybackVolumeKey('voice', userId)] || DEFAULT_REMOTE_PLAYBACK_VOLUME)
}
