import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyPreferredAudioOutputDevice,
  buildMicProcessingConstraints,
  ECHO_CANCELLATION_KEY,
  enumerateVoiceDevices,
  getPreferredMicrophoneStream,
  refreshPreferredOutputDevice,
  VOICE_INPUT_DEVICE_KEY,
  VOICE_OUTPUT_DEVICE_KEY,
} from './voiceDevices'

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
const originalSetSinkId = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'setSinkId')

function unavailableDeviceError(): DOMException {
  return new DOMException('Requested device is unavailable', 'NotFoundError')
}

describe('voice device preferences', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    if (originalMediaDevices) {
      Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
    } else {
      Reflect.deleteProperty(navigator, 'mediaDevices')
    }
    if (originalSetSinkId) {
      Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', originalSetSinkId)
    } else {
      Reflect.deleteProperty(HTMLMediaElement.prototype, 'setSinkId')
    }
  })

  it('leaves noise to RNNoise on computers and to the browser on phones', () => {
    expect(buildMicProcessingConstraints(true)).toEqual({ noiseSuppression: false, echoCancellation: true, autoGainControl: false })
    expect(buildMicProcessingConstraints(false)).toEqual({ noiseSuppression: false, echoCancellation: true, autoGainControl: true })
    expect(buildMicProcessingConstraints(true, { browserDenoiser: true })).toMatchObject({ noiseSuppression: true })
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 16) Mobile', maxTouchPoints: 5 })
    expect(buildMicProcessingConstraints(true)).toMatchObject({ noiseSuppression: true })
    expect(buildMicProcessingConstraints(false)).toMatchObject({ noiseSuppression: false })
    vi.unstubAllGlobals()
    localStorage.setItem(ECHO_CANCELLATION_KEY, '0')
    expect(buildMicProcessingConstraints(true)).toMatchObject({ echoCancellation: false })
    localStorage.removeItem(ECHO_CANCELLATION_KEY)
  })

  it('names the system default devices without an operating system', async () => {
    const enumerateDevices = vi.fn().mockResolvedValue([
      { deviceId: 'default', kind: 'audioinput', label: 'Default - Built-in Audio', groupId: 'a' },
      { deviceId: 'mic-1', kind: 'audioinput', label: 'USB Microphone', groupId: 'b' },
      { deviceId: 'default', kind: 'audiooutput', label: 'Default - Built-in Audio', groupId: 'a' },
      { deviceId: 'speaker-1', kind: 'audiooutput', label: 'Headphones', groupId: 'c' },
    ])
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { enumerateDevices },
    })

    const { inputs, outputs } = await enumerateVoiceDevices()
    expect(inputs[0]).toEqual({ id: '', label: 'Default', fullLabel: 'Default microphone' })
    expect(outputs[0]).toEqual({ id: '', label: 'Default', fullLabel: 'Default speaker' })
    expect(JSON.stringify([inputs, outputs])).not.toContain('Windows')
  })

  it('uses the system default microphone when no custom device is stored', async () => {
    const stream = {} as MediaStream
    const getUserMedia = vi.fn().mockResolvedValue(stream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    await expect(getPreferredMicrophoneStream({ channelCount: 1 })).resolves.toBe(stream)
    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        channelCount: 1,
      }),
      video: false,
    })
    expect(getUserMedia.mock.calls[0][0].audio).not.toHaveProperty('deviceId')
  })

  it('preserves and uses an available custom microphone', async () => {
    const stream = {} as MediaStream
    const getUserMedia = vi.fn().mockResolvedValue(stream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })
    localStorage.setItem(VOICE_INPUT_DEVICE_KEY, 'custom-mic')

    await expect(getPreferredMicrophoneStream()).resolves.toBe(stream)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        deviceId: { exact: 'custom-mic' },
      }),
      video: false,
    })
    expect(localStorage.getItem(VOICE_INPUT_DEVICE_KEY)).toBe('custom-mic')
  })

  it('uses the system microphone while the chosen one is unplugged and keeps the choice', async () => {
    const fallbackStream = {} as MediaStream
    const getUserMedia = vi.fn()
      .mockRejectedValueOnce(unavailableDeviceError())
      .mockResolvedValueOnce(fallbackStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })
    localStorage.setItem(VOICE_INPUT_DEVICE_KEY, 'removed-mic')

    await expect(getPreferredMicrophoneStream()).resolves.toBe(fallbackStream)
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(getUserMedia.mock.calls[0][0]).toEqual({
      audio: expect.objectContaining({
        deviceId: { exact: 'removed-mic' },
      }),
      video: false,
    })
    expect(getUserMedia.mock.calls[1][0]).toEqual({
      audio: expect.any(Object),
      video: false,
    })
    expect(getUserMedia.mock.calls[1][0].audio).not.toHaveProperty('deviceId')
    expect(localStorage.getItem(VOICE_INPUT_DEVICE_KEY)).toBe('removed-mic')
  })

  it('retries with unconstrained audio when optional processing constraints report no device', async () => {
    const fallbackStream = {} as MediaStream
    const getUserMedia = vi.fn()
      .mockRejectedValueOnce(unavailableDeviceError())
      .mockResolvedValueOnce(fallbackStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    await expect(getPreferredMicrophoneStream()).resolves.toBe(fallbackStream)
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(getUserMedia.mock.calls[0][0]).toEqual({
      audio: expect.any(Object),
      video: false,
    })
    expect(getUserMedia.mock.calls[1][0]).toEqual({
      audio: true,
      video: false,
    })
  })

  it('does not replace a custom microphone when access fails for another reason', async () => {
    const permissionError = new DOMException('Permission denied', 'NotAllowedError')
    const getUserMedia = vi.fn().mockRejectedValue(permissionError)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })
    localStorage.setItem(VOICE_INPUT_DEVICE_KEY, 'custom-mic')

    await expect(getPreferredMicrophoneStream()).rejects.toBe(permissionError)
    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(localStorage.getItem(VOICE_INPUT_DEVICE_KEY)).toBe('custom-mic')
  })

  it('preserves a custom microphone when another capture constraint is unsupported', async () => {
    const constraintError = Object.assign(
      new DOMException('Unsupported channel count', 'OverconstrainedError'),
      { constraint: 'channelCount' },
    )
    const getUserMedia = vi.fn().mockRejectedValue(constraintError)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })
    localStorage.setItem(VOICE_INPUT_DEVICE_KEY, 'custom-mic')

    await expect(getPreferredMicrophoneStream({ channelCount: 1 })).rejects.toBe(constraintError)
    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(localStorage.getItem(VOICE_INPUT_DEVICE_KEY)).toBe('custom-mic')
  })

  it('uses the system speaker while the chosen one is unplugged and keeps the choice', async () => {
    Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
      configurable: true,
      value: vi.fn(),
    })
    const element = document.createElement('audio') as HTMLAudioElement & {
      sinkId?: string
      setSinkId: (sinkId: string) => Promise<void>
    }
    const setSinkId = vi.fn()
      .mockRejectedValueOnce(unavailableDeviceError())
      .mockResolvedValueOnce(undefined)
    Object.defineProperty(element, 'setSinkId', {
      configurable: true,
      value: setSinkId,
    })
    localStorage.setItem(VOICE_OUTPUT_DEVICE_KEY, 'removed-speaker')

    await expect(applyPreferredAudioOutputDevice(element)).resolves.toBe(true)
    expect(setSinkId).toHaveBeenNthCalledWith(1, 'removed-speaker')
    expect(setSinkId).toHaveBeenNthCalledWith(2, 'default')
    expect(localStorage.getItem(VOICE_OUTPUT_DEVICE_KEY)).toBe('removed-speaker')
  })

  it('leaves the sink of an unplugged speaker and returns to it when it is back', async () => {
    Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', { configurable: true, value: vi.fn() })
    const element = { sinkId: 'headset' } as HTMLAudioElement & { sinkId: string }
    Object.assign(element, { setSinkId: async (id: string) => { Object.assign(element, { sinkId: id }) } })
    let outputs = ['default', 'speakers']
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { enumerateDevices: async () => outputs.map((deviceId) => ({ kind: 'audiooutput', deviceId, label: deviceId })) },
    })
    localStorage.setItem(VOICE_OUTPUT_DEVICE_KEY, 'headset')

    await refreshPreferredOutputDevice()
    await applyPreferredAudioOutputDevice(element)
    expect(element.sinkId).toBe('default')

    outputs = ['default', 'speakers', 'headset']
    await refreshPreferredOutputDevice()
    await applyPreferredAudioOutputDevice(element)
    expect(element.sinkId).toBe('headset')
  })

  it('preserves a custom speaker when output switching is blocked rather than unavailable', async () => {
    Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
      configurable: true,
      value: vi.fn(),
    })
    const element = document.createElement('audio') as HTMLAudioElement & {
      sinkId?: string
      setSinkId: (sinkId: string) => Promise<void>
    }
    const permissionError = new DOMException('Output selection is blocked', 'NotAllowedError')
    const setSinkId = vi.fn().mockRejectedValue(permissionError)
    Object.defineProperty(element, 'setSinkId', {
      configurable: true,
      value: setSinkId,
    })
    localStorage.setItem(VOICE_OUTPUT_DEVICE_KEY, 'custom-speaker')

    await expect(applyPreferredAudioOutputDevice(element)).resolves.toBe(false)
    expect(setSinkId).toHaveBeenCalledOnce()
    expect(localStorage.getItem(VOICE_OUTPUT_DEVICE_KEY)).toBe('custom-speaker')
  })

  it('coalesces concurrent assignments to the same output device', async () => {
    Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
      configurable: true,
      value: vi.fn(),
    })
    const element = document.createElement('audio') as HTMLAudioElement & {
      sinkId?: string
      setSinkId: (sinkId: string) => Promise<void>
    }
    let resolveAssignment: (() => void) | undefined
    const setSinkId = vi.fn().mockImplementation(() => new Promise<void>((resolve) => {
      resolveAssignment = resolve
    }))
    Object.defineProperty(element, 'setSinkId', {
      configurable: true,
      value: setSinkId,
    })
    localStorage.setItem(VOICE_OUTPUT_DEVICE_KEY, 'custom-speaker')

    const first = applyPreferredAudioOutputDevice(element)
    const second = applyPreferredAudioOutputDevice(element)

    expect(setSinkId).toHaveBeenCalledOnce()
    expect(setSinkId).toHaveBeenCalledWith('custom-speaker')
    resolveAssignment?.()
    await expect(Promise.all([first, second])).resolves.toEqual([true, true])
  })
})
