import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { getPreferredMicrophoneStream } from '../../voiceDevices'
import {
  SCREEN_SHARE_CAPTURE_READY_EVENT,
  toScreenShareDisplayMediaOptions,
  toScreenShareCaptureDiagnostics,
  useLocalMedia,
} from './useLocalMedia'
import { SCREEN_SHARE_PRESET_PROFILE, toScreenShareConstraintsForProfile } from '../screenShareQuality'

vi.mock('../../voiceDevices', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../voiceDevices')>(),
  getPreferredMicrophoneStream: vi.fn(),
}))

describe('microphone capture lifecycle', () => {
  it('stops a delayed capture after leaving rather than caching it for the next session', async () => {
    let resolve!: (stream: MediaStream) => void
    vi.mocked(getPreferredMicrophoneStream).mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    const { result } = renderHook(() => useLocalMedia())
    const pending = result.current.getMicrophoneStream()
    const rejected = expect(pending).rejects.toThrow('no longer active')
    act(() => result.current.cleanupLocalMedia())
    const track = { stop: vi.fn(), readyState: 'live' }
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream
    resolve(stream)
    await rejected
    expect(track.stop).toHaveBeenCalledOnce()
  })

  it('does not let an older capture overwrite the current room capture', async () => {
    let resolve!: (stream: MediaStream) => void
    const obsoleteTrack = { stop: vi.fn(), readyState: 'live' }
    const currentTrack = { stop: vi.fn(), readyState: 'live' }
    const obsolete = { getTracks: () => [obsoleteTrack], getAudioTracks: () => [obsoleteTrack] } as unknown as MediaStream
    const current = { getTracks: () => [currentTrack], getAudioTracks: () => [currentTrack] } as unknown as MediaStream
    vi.mocked(getPreferredMicrophoneStream)
      .mockImplementationOnce(() => new Promise((done) => { resolve = done }))
      .mockResolvedValueOnce(current)
    const { result } = renderHook(() => useLocalMedia())
    const pending = result.current.getMicrophoneStream(true)
    const rejected = expect(pending).rejects.toThrow('no longer active')
    expect(await result.current.getMicrophoneStream(true)).toBe(current)
    resolve(obsolete)
    await rejected
    expect(await result.current.getMicrophoneStream()).toBe(current)
    expect(obsoleteTrack.stop).toHaveBeenCalledOnce()
    expect(currentTrack.stop).not.toHaveBeenCalled()
    act(() => result.current.cleanupLocalMedia())
  })
})

describe('screen share capture options', () => {
  it('keeps call playback audible while the screen picker changes focus', () => {
    const video = toScreenShareConstraintsForProfile(SCREEN_SHARE_PRESET_PROFILE['1080p30'])

    expect(toScreenShareDisplayMediaOptions(video)).toEqual({
      video,
      systemAudio: 'include',
      windowAudio: 'window',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        restrictOwnAudio: true,
        suppressLocalAudioPlayback: false,
      },
    })
    expect(SCREEN_SHARE_CAPTURE_READY_EVENT).toBe('voxpery-screen-share-capture-ready')
  })

  it('records non-identifying screen audio quality settings', () => {
    const videoTrack = {
      getSettings: () => ({ width: 1920, height: 1080, frameRate: 60 }),
    } as unknown as MediaStreamTrack
    const audioTrack = {
      contentHint: 'music',
      getSettings: () => ({
        sampleRate: 48000,
        channelCount: 2,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        restrictOwnAudio: true,
        deviceId: 'private-audio-id',
      }),
    } as unknown as MediaStreamTrack

    expect(toScreenShareCaptureDiagnostics(
      SCREEN_SHARE_PRESET_PROFILE['1080p60'],
      videoTrack,
      true,
      true,
      audioTrack,
    )).toMatchObject({
      audioCaptured: true,
      audioSampleRate: 48000,
      audioChannelCount: 2,
      audioContentHint: 'music',
      audioProcessing: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        restrictOwnAudio: true,
        suppressLocalAudioPlayback: undefined,
      },
    })
  })

  it('records requested and actual capture quality without device identifiers', () => {
    const track = {
      getSettings: () => ({
        width: 1440,
        height: 900,
        frameRate: 28,
        displaySurface: 'window',
        deviceId: 'private-display-id',
      }),
    } as unknown as MediaStreamTrack

    expect(toScreenShareCaptureDiagnostics(
      SCREEN_SHARE_PRESET_PROFILE['1080p30'],
      track,
      false,
      false,
    )).toEqual({
      requestedWidth: 1920,
      requestedHeight: 1080,
      requestedFramerate: 30,
      actualWidth: 1440,
      actualHeight: 900,
      actualFramerate: 28,
      displaySurface: 'window',
      constraintsApplied: false,
      audioCaptured: false,
      videoPublished: false,
      audioPublished: false,
      simulcast: true,
    })
  })
})
