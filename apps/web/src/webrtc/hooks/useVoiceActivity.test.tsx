import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../stores/app'
import { GLOBAL_PUSH_TO_TALK_EVENT } from '../../globalPushToTalk'
import { VOICE_SETTINGS_CHANGED_EVENT } from '../../voiceDevices'
import { onThresholdFromSlider } from '../sensitivityThreshold'
import type { VoiceActivityInit, VoiceActivityReport } from '../voiceProcessing'
import { useVoiceActivity } from './useVoiceActivity'

interface FakeDetector {
  node: object
  init: VoiceActivityInit
  listener: ((report: VoiceActivityReport) => void) | null
  update: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
  onReport(listener: ((report: VoiceActivityReport) => void) | null): void
}

const worklet = vi.hoisted(() => ({ detectors: [] as FakeDetector[] }))

vi.mock('../voiceProcessingWorklet', () => ({
  loadVoiceProcessingWorklet: vi.fn(() => Promise.resolve()),
  createVoiceActivityNode: vi.fn((_ctx: AudioContext, init: VoiceActivityInit) => {
    const detector: FakeDetector = {
      node: {},
      init,
      listener: null,
      update: vi.fn(),
      destroy: vi.fn(),
      onReport(listener) {
        detector.listener = listener
      },
    }
    worklet.detectors.push(detector)
    return detector
  }),
}))

describe('useVoiceActivity', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('voxpery-settings-voice-mode', 'voice_activity')
    localStorage.setItem('voxpery-settings-noise-suppression', '0')
    useAppStore.setState({ voiceControls: {}, voiceSpeakingUserIds: [], voiceLocalSpeaking: false })
    worklet.detectors.length = 0
    vi.stubGlobal('requestAnimationFrame', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, 'hidden')
  })

  function startMonitor() {
    const source = { connect: vi.fn(), disconnect: vi.fn() }
    const audioContext = {
      state: 'running',
      sampleRate: 48_000,
      createMediaStreamSource: vi.fn(() => source),
    } as unknown as AudioContext
    const setLocalMicMuted = vi.fn().mockResolvedValue(undefined)
    const hook = renderHook(() => useVoiceActivity({
      userId: 'local-user',
      joinedChannelId: 'voice-1',
      localStream: {} as MediaStream,
      getAudioContext: () => audioContext,
      setLocalMicMuted,
    }))
    return { hook, source, setLocalMicMuted }
  }

  async function flushWorkletLoad() {
    await act(async () => {
      await Promise.resolve()
    })
  }

  function report(detector: FakeDetector, speaking: boolean) {
    act(() => detector.listener?.({ type: 'speaking', speaking }))
  }

  it('follows speaking decisions from the audio thread without touching the published microphone', async () => {
    const { hook, source, setLocalMicMuted } = startMonitor()
    act(() => hook.result.current.startLocalSpeakingMonitor())
    await flushWorkletLoad()

    expect(worklet.detectors).toHaveLength(1)
    const [detector] = worklet.detectors
    expect(source.connect).toHaveBeenCalledWith(detector.node)
    expect(detector.init.settings.noiseSuppressionEnabled).toBe(false)

    report(detector, true)
    expect(useAppStore.getState().voiceLocalSpeaking).toBe(true)
    report(detector, false)
    expect(useAppStore.getState().voiceLocalSpeaking).toBe(false)
    expect(setLocalMicMuted).not.toHaveBeenCalled()
    expect(requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('does not force the microphone open while the page is hidden', async () => {
    const { hook, setLocalMicMuted } = startMonitor()
    act(() => hook.result.current.startLocalSpeakingMonitor())
    await flushWorkletLoad()
    const [detector] = worklet.detectors

    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    report(detector, true)
    report(detector, false)

    expect(useAppStore.getState().voiceLocalSpeaking).toBe(false)
    expect(setLocalMicMuted).not.toHaveBeenCalled()
    expect(detector.destroy).not.toHaveBeenCalled()
  })

  it('sends changed thresholds to the running detector', async () => {
    const { hook } = startMonitor()
    act(() => hook.result.current.startLocalSpeakingMonitor())
    await flushWorkletLoad()
    const [detector] = worklet.detectors

    localStorage.setItem('voxpery-settings-speaking-threshold', '60')
    act(() => {
      window.dispatchEvent(new Event(VOICE_SETTINGS_CHANGED_EVENT))
    })

    expect(detector.update).toHaveBeenLastCalledWith(expect.objectContaining({
      settings: expect.objectContaining({ onThr: onThresholdFromSlider(60) }),
    }))
  })

  it('does not start a detector for a monitor stopped while the worklet loads', async () => {
    const { hook } = startMonitor()
    act(() => {
      hook.result.current.startLocalSpeakingMonitor()
      hook.result.current.stopLocalSpeakingMonitor()
    })
    await flushWorkletLoad()

    expect(worklet.detectors).toHaveLength(0)
  })

  it('replaces the previous detector when the monitor restarts', async () => {
    const { hook, source } = startMonitor()
    act(() => hook.result.current.startLocalSpeakingMonitor())
    await flushWorkletLoad()
    act(() => hook.result.current.startLocalSpeakingMonitor())
    await flushWorkletLoad()

    expect(worklet.detectors).toHaveLength(2)
    expect(worklet.detectors[0].destroy).toHaveBeenCalledOnce()
    expect(source.disconnect).toHaveBeenCalled()
    report(worklet.detectors[0], true)
    expect(useAppStore.getState().voiceLocalSpeaking).toBe(false)
  })

  it('opens and closes push-to-talk from desktop global press and release events', () => {
    localStorage.setItem('voxpery-settings-voice-mode', 'push_to_talk')
    localStorage.setItem('voxpery-settings-ptt-key', 'V')
    const setLocalMicMuted = vi.fn().mockResolvedValue(undefined)
    renderHook(() => useVoiceActivity({
      userId: 'local-user',
      joinedChannelId: 'voice-1',
      localStream: null,
      getAudioContext: () => null,
      setLocalMicMuted,
    }))

    act(() => {
      window.dispatchEvent(new CustomEvent(GLOBAL_PUSH_TO_TALK_EVENT, { detail: 'Pressed' }))
    })
    expect(setLocalMicMuted).toHaveBeenLastCalledWith(false)

    act(() => {
      window.dispatchEvent(new CustomEvent(GLOBAL_PUSH_TO_TALK_EVENT, { detail: 'Released' }))
    })
    expect(setLocalMicMuted).toHaveBeenLastCalledWith(true)
  })

  it('holds push-to-talk on a mouse side button without navigating the page', () => {
    localStorage.setItem('voxpery-settings-voice-mode', 'push_to_talk')
    localStorage.setItem('voxpery-settings-ptt-key', 'Mouse4')
    const setLocalMicMuted = vi.fn().mockResolvedValue(undefined)
    renderHook(() => useVoiceActivity({
      userId: 'local-user',
      joinedChannelId: 'voice-1',
      localStream: null,
      getAudioContext: () => null,
      setLocalMicMuted,
    }))
    const button = (type: string, which: number) => {
      const event = new MouseEvent(type, { button: which, cancelable: true })
      act(() => {
        window.dispatchEvent(event)
      })
      return event
    }

    setLocalMicMuted.mockClear()
    expect(button('mousedown', 4).defaultPrevented).toBe(false)
    expect(setLocalMicMuted).not.toHaveBeenCalled()
    expect(button('mousedown', 3).defaultPrevented).toBe(true)
    expect(setLocalMicMuted).toHaveBeenLastCalledWith(false)
    expect(button('mouseup', 3).defaultPrevented).toBe(true)
    expect(button('auxclick', 3).defaultPrevented).toBe(true)
    expect(setLocalMicMuted).toHaveBeenLastCalledWith(true)
  })

  it('closes push-to-talk when the window loses focus', () => {
    localStorage.setItem('voxpery-settings-voice-mode', 'push_to_talk')
    const setLocalMicMuted = vi.fn().mockResolvedValue(undefined)
    renderHook(() => useVoiceActivity({
      userId: 'local-user',
      joinedChannelId: 'voice-1',
      localStream: null,
      getAudioContext: () => null,
      setLocalMicMuted,
    }))

    act(() => {
      window.dispatchEvent(new CustomEvent(GLOBAL_PUSH_TO_TALK_EVENT, { detail: 'Pressed' }))
      window.dispatchEvent(new Event('blur'))
    })

    expect(setLocalMicMuted).toHaveBeenLastCalledWith(true)
  })
})
