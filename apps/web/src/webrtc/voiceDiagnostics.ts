import { isServerConnectionError } from '../connectionError'

export type RnnoiseRuntimeStatus = 'disabled' | 'loading' | 'ready' | 'failed'

export interface VoiceTrackSettingsDiagnostics {
  sampleRate?: number
  sampleSize?: number
  channelCount?: number
  latency?: number
  echoCancellation?: boolean
  noiseSuppression?: boolean
  autoGainControl?: boolean
}

export interface VoiceProcessingConstraintsDiagnostics {
  /** Newer browsers also name what is cancelled, for example `all` or `remote-only`. */
  echoCancellation?: boolean | string
  noiseSuppression?: boolean
  autoGainControl?: boolean
}

export interface VoiceAudioContextDiagnostics {
  sampleRate?: number
  state?: string
  baseLatency?: number
  outputLatency?: number
}

export interface VoiceLiveProcessingDiagnostics {
  rmsDb?: number
  floorGain?: number
  isolationGain?: number
  likelySpeech?: boolean
}

export interface VoiceActivityDiagnostics {
  mode?: 'voice_activity' | 'push_to_talk'
  gateOpen?: boolean
  speaking?: boolean
  rmsDb?: number
  smoothedRmsDb?: number
  onThresholdDb?: number
  offThresholdDb?: number
  openFrames?: number
  belowFrames?: number
}

export interface VoiceNetworkDiagnosticsSnapshot {
  pingMs?: number | null
  wsPingMs?: number | null
  rtcPingMs?: number | null
  packetLossPct?: number | null
  jitterMs?: number | null
  pingJitterMs?: number | null
  pingSource?: 'rtc' | 'ws' | null
}

export interface VoiceLivekitDiagnostics {
  roomState?: string
  participants?: number
  remoteStreams?: number
  adaptiveStream?: boolean
  dynacast?: boolean
  microphonePublished?: boolean
  microphoneSource?: 'processed-webaudio' | 'browser-native'
  microphoneAudioPreset?: 'music' | 'musicHighQuality'
  microphoneDtx?: boolean
  microphoneRed?: boolean
  microphoneForceStereo?: boolean
}

export interface ScreenShareCaptureDiagnostics {
  requestedWidth?: number
  requestedHeight?: number
  requestedFramerate?: number
  actualWidth?: number
  actualHeight?: number
  actualFramerate?: number
  displaySurface?: string
  constraintsApplied?: boolean
  audioCaptured?: boolean
  audioSampleRate?: number
  audioChannelCount?: number
  audioContentHint?: 'music'
  audioProcessing?: VoiceProcessingConstraintsDiagnostics & {
    restrictOwnAudio?: boolean
    suppressLocalAudioPlayback?: boolean
  }
  videoPublished?: boolean
  audioPublished?: boolean
  audioPreset?: 'musicHighQualityStereo'
  audioMaxBitrateKbps?: 128
  audioDtx?: false
  audioRed?: true
  audioForceStereo?: true
  simulcast?: boolean
  codec?: string
  scalabilityMode?: string
  /** The quality the sharer picked while sharing ('auto' by default). */
  quality?: string
  /** Whether the video encoder turned out to be hardware (checked for H.264 only). */
  encoder?: 'hardware' | 'software' | 'unknown'
  /** The codec the share started with before it switched to `codec`. */
  codecFallbackFrom?: string
}

export interface ScreenShareOutboundDiagnostics {
  width?: number
  height?: number
  framesPerSecond?: number
  bitrateKbps?: number
  packetsSent?: number
  packetsLost?: number
  qualityLimitationReason?: string
  encoderImplementation?: string
  powerEfficientEncoder?: boolean
}

export interface ScreenShareAudioOutboundDiagnostics {
  bitrateKbps?: number
  packetsSent?: number
  packetsLost?: number
  codec?: string
  channels?: number
  audioLevel?: number
  totalAudioEnergy?: number
  totalSamplesDuration?: number
}

export interface ScreenAudioDiagnosticSample {
  direction: 'capture' | 'receive' | 'capture-pcm' | 'receive-pcm'
  slot: number
  sampledAt: number
  rmsDb?: number
  minimumRmsDb?: number
  contextState?: AudioContextState
  samples?: number
  streamEpoch?: number
  audioLevel?: number
  packetsLost?: number
  packetsReceived?: number
  jitterMs?: number
  concealedSamples?: number
  silentConcealedSamples?: number
  totalAudioEnergy?: number
  totalSamplesDuration?: number
}

export interface VoiceRuntimeDiagnostics {
  /** Stage durations in ms; `pendingStage` is the stage a running join waits for, `failedStage` where it failed. */
  joinTiming?: { totalMs: number; outcome: 'joining' | 'connected' | 'failed'; [stage: string]: number | string }
  benchmarkSchemaVersion?: number
  rnnoiseStatus?: RnnoiseRuntimeStatus
  rnnoiseError?: string
  rnnoiseWorkletUrl?: string
  noiseSuppressionEnabled?: boolean
  voiceInputProfile?: string
  speakingPreset?: string
  speakingThreshold?: number
  speakingThresholdDb?: number
  suppressionTuning?: string
  aggressiveIsolation?: boolean
  inputVolume?: number
  mobileOptimizedPipeline?: boolean
  nativeMicrophonePipeline?: boolean
  microphoneFallbackReason?: string
  captureConstraints?: VoiceProcessingConstraintsDiagnostics
  rawMicTrackSettings?: VoiceTrackSettingsDiagnostics
  processedMicTrackSettings?: VoiceTrackSettingsDiagnostics
  audioContext?: VoiceAudioContextDiagnostics
  liveProcessing?: VoiceLiveProcessingDiagnostics
  voiceActivity?: VoiceActivityDiagnostics
  network?: VoiceNetworkDiagnosticsSnapshot
  livekit?: VoiceLivekitDiagnostics
  screenShare?: ScreenShareCaptureDiagnostics
  screenShareOutbound?: ScreenShareOutboundDiagnostics
  screenShareAudioOutbound?: ScreenShareAudioOutboundDiagnostics
  screenAudioHistory?: ScreenAudioDiagnosticSample[]
  screenAudioPlayback?: { volume: number; muted: boolean; paused: boolean; readyState: number; trackEnabled?: boolean; trackMuted?: boolean }[]
  updatedAt?: string
}

export const VOICE_DIAGNOSTICS_STORAGE_KEY = 'voxperyVoiceDiagnostics'

declare global {
  interface Window {
    __VOXPERY_VOICE_DIAGNOSTICS__?: VoiceRuntimeDiagnostics
  }
}

export function isVoiceDiagnosticsEnabled(): boolean {
  if (typeof window === 'undefined') return false

  try {
    return window.localStorage.getItem(VOICE_DIAGNOSTICS_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function updateVoiceDiagnostics(patch: VoiceRuntimeDiagnostics): void {
  if (typeof window === 'undefined') return
  if (!isVoiceDiagnosticsEnabled()) {
    delete window.__VOXPERY_VOICE_DIAGNOSTICS__
    return
  }

  window.__VOXPERY_VOICE_DIAGNOSTICS__ = {
    ...(window.__VOXPERY_VOICE_DIAGNOSTICS__ ?? {}),
    ...patch,
    updatedAt: new Date().toISOString(),
  }
}

export function getVoiceDiagnosticsSnapshot(): VoiceRuntimeDiagnostics | null {
  if (typeof window === 'undefined') return null
  const snapshot = window.__VOXPERY_VOICE_DIAGNOSTICS__
  return snapshot ? { ...snapshot } : null
}

export function recordScreenAudioDiagnostics(samples: ScreenAudioDiagnosticSample[]): void {
  if (!isVoiceDiagnosticsEnabled()) return
  const previous = window.__VOXPERY_VOICE_DIAGNOSTICS__?.screenAudioHistory ?? []
  const cutoff = Date.now() - 60_000
  const history = [...previous, ...samples].filter(sample => sample.sampledAt >= cutoff).slice(-240)
  updateVoiceDiagnostics({
    screenAudioHistory: history,
    screenAudioPlayback: Array.from(document.querySelectorAll<HTMLAudioElement>('audio[data-remote-audio-kind="screen"]')).map(element => {
      const track = (element.srcObject as MediaStream | null)?.getAudioTracks?.()[0]
      return {
        volume: element.volume, muted: element.muted, paused: element.paused, readyState: element.readyState,
        trackEnabled: track?.enabled, trackMuted: track?.muted,
      }
    }),
  })
}

export function formatVoiceDiagnosticsSnapshot(snapshot: VoiceRuntimeDiagnostics): string {
  return JSON.stringify(snapshot, null, 2)
}

function pickFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function pickBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export function roundVoiceDiagnosticNumber(value: number, decimals = 1): number {
  if (!Number.isFinite(value)) return 0
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

export function linearToDbDiagnostic(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return -100
  return Math.max(-100, roundVoiceDiagnosticNumber(20 * Math.log10(value), 1))
}

export function toVoiceTrackSettingsDiagnostics(
  settings: MediaTrackSettings | null | undefined,
): VoiceTrackSettingsDiagnostics | undefined {
  if (!settings) return undefined
  const settingsWithLatency = settings as MediaTrackSettings & { latency?: number }
  return {
    sampleRate: pickFiniteNumber(settings.sampleRate),
    sampleSize: pickFiniteNumber(settings.sampleSize),
    channelCount: pickFiniteNumber(settings.channelCount),
    latency: pickFiniteNumber(settingsWithLatency.latency),
    echoCancellation: pickBoolean(settings.echoCancellation),
    noiseSuppression: pickBoolean(settings.noiseSuppression),
    autoGainControl: pickBoolean(settings.autoGainControl),
  }
}

export function toVoiceProcessingConstraintsDiagnostics(
  constraints: MediaTrackConstraints,
): VoiceProcessingConstraintsDiagnostics {
  return {
    echoCancellation: pickBoolean(constraints.echoCancellation),
    noiseSuppression: pickBoolean(constraints.noiseSuppression),
    autoGainControl: pickBoolean(constraints.autoGainControl),
  }
}

export function toVoiceAudioContextDiagnostics(ctx: AudioContext): VoiceAudioContextDiagnostics {
  const ctxWithOutputLatency = ctx as AudioContext & { outputLatency?: number }
  return {
    sampleRate: pickFiniteNumber(ctx.sampleRate),
    state: ctx.state,
    baseLatency: pickFiniteNumber(ctx.baseLatency),
    outputLatency: pickFiniteNumber(ctxWithOutputLatency.outputLatency),
  }
}

export type VoiceQualityLevel = 'unknown' | 'good' | 'fair' | 'poor'

export interface VoiceNetworkMetrics {
  hasActiveVoiceSession: boolean
  pingMs: number | null
  packetLossPct: number | null
  jitterMs: number | null
  pingJitterMs: number | null
}

export interface VoiceQualitySummary {
  level: VoiceQualityLevel
  reason: string
}

export interface VoiceErrorInfo {
  level: 'error' | 'info'
  title: string
  message: string
}

export function getVoiceNetworkQuality(metrics: VoiceNetworkMetrics): VoiceQualitySummary {
  const { hasActiveVoiceSession, pingMs, packetLossPct, jitterMs, pingJitterMs } = metrics
  if (!hasActiveVoiceSession || pingMs == null) {
    return { level: 'unknown', reason: 'Voice quality is being measured.' }
  }

  if (pingMs >= 220 || (packetLossPct ?? 0) >= 5 || (jitterMs ?? 0) >= 45) {
    return { level: 'poor', reason: 'High latency, packet loss, or jitter may affect voice.' }
  }

  if (pingMs >= 120 || (packetLossPct ?? 0) >= 2 || (jitterMs ?? 0) >= 25 || (pingJitterMs ?? 0) >= 35) {
    return { level: 'fair', reason: 'Voice is usable, but the connection is not ideal.' }
  }

  return { level: 'good', reason: 'Voice connection looks healthy.' }
}

export function getVoicePingLevel(hasActiveVoiceSession: boolean, pingMs: number | null): VoiceQualityLevel {
  if (!hasActiveVoiceSession || pingMs == null) return 'unknown'
  if (pingMs >= 220) return 'poor'
  if (pingMs >= 120) return 'fair'
  return 'good'
}

export function voiceQualityLabel(level: VoiceQualityLevel): string {
  if (level === 'good') return 'Good voice quality'
  if (level === 'fair') return 'Fair voice quality'
  if (level === 'poor') return 'Poor voice quality'
  return 'Measuring voice quality'
}

export function formatMetric(value: number | null, suffix: string, fallback = 'Measuring'): string {
  return value == null ? fallback : `${value}${suffix}`
}

export function getVoiceQualityAdvice(
  summary: VoiceQualitySummary,
  roomState: string,
): string {
  if (roomState === 'reconnecting') {
    return 'Voice is reconnecting. Stay in the channel; Voxpery will resync when the network returns.'
  }
  if (summary.level === 'poor') {
    return 'Try a steadier connection, close heavy downloads, or move closer to your router.'
  }
  if (summary.level === 'fair') {
    return 'If audio breaks up, reduce network load or switch to a more stable connection.'
  }
  if (summary.level === 'good') {
    return 'No action needed.'
  }
  return 'Stats appear after the media room connects and the first samples arrive.'
}

export function buildVoiceDiagnosticRows(metrics: VoiceNetworkMetrics, voiceMode: string) {
  return [
    { label: 'Ping', value: formatMetric(metrics.pingMs, ' ms') },
    { label: 'Loss', value: formatMetric(metrics.packetLossPct, '%') },
    { label: 'Jitter', value: formatMetric(metrics.jitterMs, ' ms') },
    { label: 'Mode', value: voiceMode === 'push_to_talk' ? 'Push to talk' : 'Voice activity' },
  ]
}

export function classifyVoiceError(err: unknown): VoiceErrorInfo {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const lower = raw.toLowerCase()

  if (lower.includes('timed out on this server')) {
    return {
      level: 'info',
      title: 'You are timed out',
      message: 'You cannot join voice on this server until your timeout ends.',
    }
  }

  if (
    lower.includes('voice access denied') ||
    lower.includes('missing required permission') ||
    lower.includes('forbidden')
  ) {
    return {
      level: 'info',
      title: 'Voice access denied',
      message: "You don't have permission to connect to this voice channel.",
    }
  }

  if (
    lower.includes('feature_disabled') ||
    lower.includes('voice service is not configured') ||
    (lower.includes('livekit') && lower.includes('not configured')) ||
    lower.includes('internal server error')
  ) {
    return {
      level: 'error',
      title: 'Voice service unavailable',
      message: 'Voice media service is unavailable right now. Try again after the server voice configuration is fixed.',
    }
  }

  if (lower.includes('websocket is not connected')) {
    return {
      level: 'error',
      title: 'Voice service reconnecting',
      message: 'The app is reconnecting to the server. Wait a few seconds and try joining voice again.',
    }
  }

  if (isServerConnectionError(raw)) {
    return {
      level: 'error',
      title: 'Voice server unreachable',
      message: 'Voxpery could not reach the server while preparing voice. Check the connection and retry.',
    }
  }

  if (lower.includes('timeout')) {
    return {
      level: 'error',
      title: 'Voice connection timed out',
      message: 'Voxpery could not reach the voice media service in time. Check your network and retry.',
    }
  }

  if (lower.includes('permission denied') || lower.includes('notallowederror') || lower.includes('microphone permission')) {
    return {
      level: 'error',
      title: 'Microphone access required',
      message: 'Allow microphone access in your browser or system settings, then retry voice.',
    }
  }

  if (lower.includes('notfounderror') || lower.includes('device not found') || lower.includes('no microphone')) {
    return {
      level: 'error',
      title: 'No microphone detected',
      message: 'Connect a microphone or choose another input device, then retry voice.',
    }
  }

  if (lower.includes('notreadableerror') || lower.includes('in use by another app') || lower.includes('microphone is in use')) {
    return {
      level: 'error',
      title: 'Microphone is busy',
      message: 'Close other apps using the microphone, then retry voice.',
    }
  }

  if (lower.includes('not supported by this app runtime')) {
    return {
      level: 'error',
      title: 'Voice not supported here',
      message: 'This app cannot make voice calls on this system. Open Voxpery in a browser such as Chrome or Firefox to join voice.',
    }
  }

  if (
    // Match ICE at a word start so "voice", "device" or "service" are not mistaken for network failures.
    /\bice/.test(lower) ||
    lower.includes('failed to connect') ||
    lower.includes('network') ||
    lower.includes('disconnected')
  ) {
    return {
      level: 'error',
      title: 'Voice connection failed',
      message: 'The voice media connection failed. Check your network, VPN, firewall, or LiveKit reachability and retry.',
    }
  }

  return {
    level: 'error',
    title: 'Voice action failed',
    message: raw || 'Voice action failed. Try again in a few seconds.',
  }
}
