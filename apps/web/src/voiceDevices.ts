import { t } from './i18n'
import { shouldUseLightweightMobileVoicePipeline } from './webrtc/mobileVoicePipeline'
import { rememberMicrophoneCaptureTiming } from './webrtc/voiceJoinTiming'

export const VOICE_SETTINGS_CHANGED_EVENT = 'voxpery-voice-settings-changed'

export const VOICE_INPUT_DEVICE_KEY = 'voxpery-settings-input-device-id'
export const VOICE_OUTPUT_DEVICE_KEY = 'voxpery-settings-output-device-id'
// The system default device, whatever the OS calls it (Windows, macOS, Linux and browsers alike).
export const DEFAULT_INPUT_DEVICE_LABEL = t('Default')
export const DEFAULT_OUTPUT_DEVICE_LABEL = t('Default')
export const DEFAULT_INPUT_DEVICE_FULL_LABEL = t('Default microphone')
export const DEFAULT_OUTPUT_DEVICE_FULL_LABEL = t('Default speaker')
const NOISE_SUPPRESSION_KEY = 'voxpery-settings-noise-suppression'
export const ECHO_CANCELLATION_KEY = 'voxpery-settings-echo-cancellation'

export type VoiceDeviceOption = {
  id: string
  label: string
  fullLabel: string
}

export type MicrophonePermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported'

function readStoredDeviceId(key: string): string {
  try {
    return localStorage.getItem(key)?.trim() ?? ''
  } catch {
    return ''
  }
}


function isUnavailableDeviceError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const typedError = error as {
    name?: unknown
    constraint?: unknown
    constraintName?: unknown
  }
  const name = String(typedError.name ?? '')
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return true
  if (name !== 'OverconstrainedError' && name !== 'ConstraintNotSatisfiedError') return false
  const constraint = String(typedError.constraint ?? typedError.constraintName ?? '')
  return constraint === '' || constraint === 'deviceId'
}

export function isStoredNoiseSuppressionEnabled(): boolean {
  try {
    return localStorage.getItem(NOISE_SUPPRESSION_KEY) !== '0'
  } catch {
    return true
  }
}

/** On by default. Off is for headphone users whose own voice is cut while others talk. */
export function isStoredEchoCancellationEnabled(): boolean {
  try {
    return localStorage.getItem(ECHO_CANCELLATION_KEY) !== '0'
  } catch {
    return true
  }
}

/**
 * The browser's own noise suppression runs only where RNNoise does not (phones, or RNNoise failed
 * to load). In front of RNNoise it makes RNNoise remove parts of the speech.
 */
export function buildMicProcessingConstraints(
  noiseSuppressionEnabled: boolean,
  { browserDenoiser = shouldUseLightweightMobileVoicePipeline() }: { browserDenoiser?: boolean } = {},
): MediaTrackConstraints {
  return {
    noiseSuppression: noiseSuppressionEnabled && browserDenoiser,
    echoCancellation: isStoredEchoCancellationEnabled(),
    autoGainControl: !noiseSuppressionEnabled,
  }
}

export function getStoredVoiceInputDeviceId(): string {
  return readStoredDeviceId(VOICE_INPUT_DEVICE_KEY)
}

export function getStoredVoiceOutputDeviceId(): string {
  return readStoredDeviceId(VOICE_OUTPUT_DEVICE_KEY)
}

/** Whether the capture runs on a stand-in because the chosen microphone was not connected. */
export function isTrackFromAnotherDevice(track: MediaStreamTrack | null, preferredDeviceId: string): boolean {
  const deviceId = track?.getSettings?.().deviceId
  return !!preferredDeviceId && !!deviceId && deviceId !== preferredDeviceId
}

export function buildPreferredMicrophoneConstraints(deviceId = getStoredVoiceInputDeviceId()): MediaTrackConstraints {
  const noiseSuppressionEnabled = isStoredNoiseSuppressionEnabled()
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    ...buildMicProcessingConstraints(noiseSuppressionEnabled),
  }
}

async function captureMicrophone(
  constraints: MediaTrackConstraints | true,
): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: constraints,
    video: false,
  })
}

async function capturePreferredMicrophoneStream(
  overrides: MediaTrackConstraints = {},
): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access is not supported in this browser')
  }

  const preferredDeviceId = getStoredVoiceInputDeviceId()
  const preferredConstraints = {
    ...buildPreferredMicrophoneConstraints(),
    ...overrides,
  }

  try {
    return await captureMicrophone(preferredConstraints)
  } catch (error) {
    if (!isUnavailableDeviceError(error)) throw error

    if (preferredDeviceId) {
      // The choice stays stored: the device may only be unplugged for now.
      try {
        return await captureMicrophone({
          ...buildPreferredMicrophoneConstraints(''),
          ...overrides,
        })
      } catch (fallbackError) {
        if (!isUnavailableDeviceError(fallbackError)) throw fallbackError
      }
    }

    // Chromium/WebView variants can report NotFoundError for optional audio
    // processing constraints even when the system microphone is available.
    // A final unconstrained request distinguishes that case from a genuinely
    // missing device without masking permission or busy-device failures.
    return captureMicrophone(true)
  }
}

export async function applyMicTrackProcessingConstraints(
  audioTrack: MediaStreamTrack | null,
  noiseSuppressionEnabled: boolean,
  options?: { browserDenoiser?: boolean },
): Promise<void> {
  if (!audioTrack || typeof audioTrack.applyConstraints !== 'function') return
  try {
    await audioTrack.applyConstraints(buildMicProcessingConstraints(noiseSuppressionEnabled, options))
  } catch {
    // ignore unsupported constraints
  }
}

export function supportsAudioOutputSelection(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype
}

function fallbackDeviceLabel(kind: 'audioinput' | 'audiooutput', index: number): string {
  return kind === 'audioinput' ? t('Microphone {{number}}', { number: index }) : t('Speaker {{number}}', { number: index })
}

function createVoiceDeviceOptions(
  devices: MediaDeviceInfo[],
  kind: 'audioinput' | 'audiooutput',
): VoiceDeviceOption[] {
  const filtered = devices.filter((device) => device.kind === kind && device.deviceId !== 'default')
  const options = filtered.map((device, index) => {
    const fullLabel = device.label?.trim() || fallbackDeviceLabel(kind, index + 1)
    return {
      id: device.deviceId,
      label: fullLabel,
      fullLabel,
    }
  })
  const defaultLabel = kind === 'audioinput' ? DEFAULT_INPUT_DEVICE_LABEL : DEFAULT_OUTPUT_DEVICE_LABEL
  const defaultFullLabel = kind === 'audioinput' ? DEFAULT_INPUT_DEVICE_FULL_LABEL : DEFAULT_OUTPUT_DEVICE_FULL_LABEL
  return [{ id: '', label: defaultLabel, fullLabel: defaultFullLabel }, ...options]
}

export async function enumerateVoiceDevices(): Promise<{
  inputs: VoiceDeviceOption[]
  outputs: VoiceDeviceOption[]
  canSelectOutput: boolean
  labelsUnlocked: boolean
}> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return {
      inputs: [{ id: '', label: DEFAULT_INPUT_DEVICE_LABEL, fullLabel: DEFAULT_INPUT_DEVICE_FULL_LABEL }],
      outputs: [{ id: '', label: DEFAULT_OUTPUT_DEVICE_LABEL, fullLabel: DEFAULT_OUTPUT_DEVICE_FULL_LABEL }],
      canSelectOutput: false,
      labelsUnlocked: false,
    }
  }

  const devices = await navigator.mediaDevices.enumerateDevices()
  const inputs = createVoiceDeviceOptions(devices, 'audioinput')
  const outputs = createVoiceDeviceOptions(devices, 'audiooutput')
  const labelsUnlocked = devices.some(
    (device) => (device.kind === 'audioinput' || device.kind === 'audiooutput')
      && device.deviceId !== 'default'
      && device.label.trim().length > 0,
  )

  return {
    inputs,
    outputs,
    canSelectOutput: supportsAudioOutputSelection() && outputs.some((device) => device.id !== ''),
    labelsUnlocked,
  }
}

export async function getMicrophonePermissionState(): Promise<MicrophonePermissionState> {
  if (!navigator.mediaDevices?.getUserMedia) return 'unsupported'
  if (!navigator.permissions?.query) return 'unsupported'
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName })
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state
    }
    return 'unsupported'
  } catch {
    return 'unsupported'
  }
}

export async function requestVoiceDeviceAccess(): Promise<boolean> {
  if (!navigator.mediaDevices?.getUserMedia) return false
  try {
    const noiseSuppressionEnabled = isStoredNoiseSuppressionEnabled()
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...buildMicProcessingConstraints(noiseSuppressionEnabled),
      },
      video: false,
    })
    stream.getTracks().forEach((track) => track.stop())
    return true
  } catch {
    return false
  }
}

type SinkSelectableAudioElement = HTMLAudioElement & {
  sinkId?: string
  setSinkId?: (sinkId: string) => Promise<void>
}

export async function getPreferredMicrophoneStream(overrides: MediaTrackConstraints = {}): Promise<MediaStream> {
  const startedAt = performance.now()
  const stream = await capturePreferredMicrophoneStream(overrides)
  rememberMicrophoneCaptureTiming(stream, startedAt)
  return stream
}

type OutputDeviceAssignment = {
  targetId: string
  promise: Promise<boolean>
}

const outputDeviceAssignments = new WeakMap<HTMLAudioElement, OutputDeviceAssignment>()

let missingOutputDeviceId = ''

/** An element keeps the sink of an unplugged speaker, so its absence has to be looked up. */
export async function refreshPreferredOutputDevice(): Promise<void> {
  const preferredSinkId = getStoredVoiceOutputDeviceId()
  if (!preferredSinkId || !navigator.mediaDevices?.enumerateDevices) return
  try {
    const outputs = (await navigator.mediaDevices.enumerateDevices())
      .filter((device) => device.kind === 'audiooutput' && device.deviceId)
    const missing = outputs.length > 0 && !outputs.some((device) => device.deviceId === preferredSinkId)
    missingOutputDeviceId = missing ? preferredSinkId : ''
  } catch {
    missingOutputDeviceId = ''
  }
}

export async function applyPreferredAudioOutputDevice(element: HTMLAudioElement): Promise<boolean> {
  if (!supportsAudioOutputSelection()) return false
  const sinkElement = element as SinkSelectableAudioElement
  if (typeof sinkElement.setSinkId !== 'function') return false

  const storedSinkId = getStoredVoiceOutputDeviceId()
  const preferredSinkId = storedSinkId && storedSinkId !== missingOutputDeviceId ? storedSinkId : 'default'

  const currentAssignment = outputDeviceAssignments.get(element)
  if (currentAssignment?.targetId === preferredSinkId) return currentAssignment.promise

  const assign = async (): Promise<boolean> => {
    try {
      if (sinkElement.sinkId !== preferredSinkId) {
        await sinkElement.setSinkId(preferredSinkId)
      }
      return true
    } catch (error) {
      if (preferredSinkId !== 'default' && isUnavailableDeviceError(error)) {
        try {
          if (sinkElement.sinkId !== 'default') await sinkElement.setSinkId('default')
          return true
        } catch {
          // ignore fallback failures
        }
      }
      return false
    }
  }

  const promise = currentAssignment
    ? currentAssignment.promise.catch(() => false).then(assign)
    : assign()
  outputDeviceAssignments.set(element, { targetId: preferredSinkId, promise })
  const clearAssignment = () => {
    if (outputDeviceAssignments.get(element)?.promise === promise) {
      outputDeviceAssignments.delete(element)
    }
  }
  void promise.then(clearAssignment, clearAssignment)
  return promise
}
