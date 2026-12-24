import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from '../../stores/toast'
import { VOICE_INPUT_DEVICE_KEY } from '../../voiceDevices'
import { DEVICE_CHANGE_SETTLE_MS, useMicrophoneRecovery } from './useMicrophoneRecovery'

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')

describe('microphone recovery', () => {
  let connected: string[]
  let microphone: MediaStreamTrack | null
  let canCapture: boolean
  let mediaDevices: EventTarget & { enumerateDevices: () => Promise<unknown[]> }
  const track = (deviceId: string, readyState = 'live') => (
    { readyState, getSettings: () => ({ deviceId }) } as unknown as MediaStreamTrack
  )
  const recapture = vi.fn<() => Promise<boolean>>()
  const titles = () => useToastStore.getState().toasts.map((toast) => toast.title)
  const isInCall = () => true
  const getMicrophone = () => microphone
  const mayCapture = () => canCapture
  const setup = () => renderHook(() => useMicrophoneRecovery({
    joinedChannelId: 'voice', canCapture: mayCapture, isInCall, getMicrophone, recapture,
  }))
  const changeDevices = async (...devices: string[]) => {
    connected = devices
    mediaDevices.dispatchEvent(new Event('devicechange'))
    await act(() => vi.advanceTimersByTimeAsync(DEVICE_CHANGE_SETTLE_MS))
  }

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.setItem(VOICE_INPUT_DEVICE_KEY, 'headset')
    connected = ['built-in', 'headset']
    microphone = track('headset')
    canCapture = true
    mediaDevices = Object.assign(new EventTarget(), {
      enumerateDevices: async () => connected.map((deviceId) => ({ kind: 'audioinput', deviceId })),
    })
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: mediaDevices })
    useToastStore.setState({ toasts: [] })
    recapture.mockReset().mockImplementation(async () => {
      microphone = track(connected.includes('headset') ? 'headset' : 'built-in')
      return true
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    localStorage.clear()
    if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
    else Reflect.deleteProperty(navigator, 'mediaDevices')
  })

  it('uses the default microphone while the headset is unplugged and returns to it', async () => {
    setup()
    await changeDevices('built-in')
    expect(recapture).toHaveBeenCalledTimes(1)
    expect(titles()).toEqual(['Your chosen microphone is not connected'])

    await changeDevices('built-in', 'headset')
    expect(recapture).toHaveBeenCalledTimes(2)
    expect(microphone?.getSettings().deviceId).toBe('headset')

    await changeDevices('built-in', 'headset', 'webcam')
    expect(recapture).toHaveBeenCalledTimes(2)
  })

  it('tells about a missing headset when a call starts without it', () => {
    microphone = track('built-in')
    setup()
    expect(titles()).toEqual(['Your chosen microphone is not connected'])
    expect(recapture).not.toHaveBeenCalled()
  })

  it('goes back to a headset that returned while the default microphone was opening', async () => {
    recapture.mockImplementationOnce(async () => {
      microphone = track('built-in')
      connected = ['built-in', 'headset']
      mediaDevices.dispatchEvent(new Event('devicechange'))
      return true
    })
    setup()
    await changeDevices('built-in')
    expect(microphone?.getSettings().deviceId).toBe('headset')
    await act(() => vi.advanceTimersByTimeAsync(DEVICE_CHANGE_SETTLE_MS))
    expect(recapture).toHaveBeenCalledTimes(2)
    expect(titles()).toEqual([])
  })

  it('tries a few times and then says that nobody hears the user', async () => {
    microphone = track('headset', 'ended')
    recapture.mockResolvedValue(false)
    const { result } = setup()
    act(() => { void result.current() })
    await act(() => vi.advanceTimersByTimeAsync(3900))
    expect(recapture).toHaveBeenCalledTimes(2)
    expect(titles()).toEqual([])
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(recapture).toHaveBeenCalledTimes(3)
    expect(titles()).toEqual(['Your microphone stopped working'])
  })

  it('waits where a capture is not possible yet', async () => {
    canCapture = false
    setup()
    await changeDevices('built-in')
    expect(recapture).not.toHaveBeenCalled()
  })
})
