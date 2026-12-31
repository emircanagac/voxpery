import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemberInfo } from '../api'
import { resolveAvatarUrl } from '../api'
import type { Channel, Server, User } from '../types'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useToastStore } from '../stores/toast'
import { useLiveKitVoice, type UseLiveKitVoiceState } from '../webrtc/useLiveKitVoice'
import { MicrophoneBlockedError } from '../webrtc/microphoneBlocked'
import { markRemoteVideoTrackSource } from '../webrtc/remoteMediaControls'
import { setVoiceShortcutCaptureActive, VOICE_SHORTCUT_EVENTS, VOICE_SHORTCUT_STORAGE_KEYS } from '../voiceShortcuts'
import ActiveCallBar from './ActiveCallBar'
import type { VoiceJoinOptions } from './voiceChannelNavigation'
import { SCREEN_SHARE_CAPTURE_READY_EVENT } from '../webrtc/hooks/useLocalMedia'
import * as voiceDevices from '../voiceDevices'
import { isBrowserSupported } from 'livekit-client'
import { useVoiceNetworkStore } from '../webrtc/voiceNetworkStore'

type VoiceWindow = Window & { __voxperyJoinVoice?: (id: string, options?: VoiceJoinOptions) => Promise<void> }

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
afterEach(() => {
  if (originalMediaDevices) Object.defineProperty(navigator, 'mediaDevices', originalMediaDevices)
  else Reflect.deleteProperty(navigator, 'mediaDevices')
})
import {
  markRemoteAudioTrackSource,
  setRemoteMicrophoneStreamsPlaybackMuted,
} from '../webrtc/remoteMediaControls'
import {
  getRemotePlaybackVolume,
  readRemotePlaybackVolumes,
  writePreviousScreenPlaybackVolume,
  writeRemotePlaybackVolumes,
  remoteVoiceVolumeLimit,
  resetVoiceBoostForTests,
} from '../webrtc/remotePlaybackVolume'

vi.mock('../webrtc/useLiveKitVoice', () => ({
  useLiveKitVoice: vi.fn(),
}))

vi.mock('livekit-client', async (importOriginal) => ({
  ...await importOriginal<typeof import('livekit-client')>(),
  isBrowserSupported: vi.fn(() => true),
}))

const localUser: User = {
  id: 'user-local',
  username: 'cooluser',
  email: 'cooluser@example.test',
  email_verified: true,
  status: 'online',
}

const server: Server = {
  id: 'server-1',
  name: 'Voxpery',
  owner_id: localUser.id,
  invite_code: 'invite',
}

const voiceChannel: Channel = {
  id: 'voice-1',
  server_id: server.id,
  name: 'General',
  channel_type: 'voice',
  position: 0,
}

const members: MemberInfo[] = [
  {
    user_id: localUser.id,
    username: localUser.username,
    avatar_url: null,
    role: 'member',
    status: 'online',
    role_color: null,
  },
  {
    user_id: 'peer-1',
    username: 'admin',
    avatar_url: null,
    role: 'member',
    status: 'online',
    role_color: null,
  },
]

function mediaTrack(kind: 'audio' | 'video', id: string, flags?: Partial<MediaStreamTrack>) {
  return {
    id,
    kind,
    enabled: true,
    label: kind === 'video' ? 'screen share' : 'microphone',
    muted: false,
    readyState: 'live',
    ...flags,
  } as MediaStreamTrack
}

function mockMobileViewport(matches: boolean) {
  vi.mocked(window.matchMedia).mockImplementation((query) => ({
    matches,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

type MockAudioContextInstance = {
  createMediaStreamDestination: ReturnType<typeof vi.fn>
  createMediaStreamSource: ReturnType<typeof vi.fn>
  createGain: ReturnType<typeof vi.fn>
}

let restoreAudioContextMock: (() => void) | null = null

/** What analysers of the (shared) AudioContext read. */
let receivedSample = 0.1

function installAudioContextMock(options: { failMediaStreamSource?: boolean } = {}): MockAudioContextInstance[] {
  const original = Object.getOwnPropertyDescriptor(window, 'AudioContext')
  const instances: MockAudioContextInstance[] = []

  class MockAudioContext {
    state: AudioContextState = 'running'
    currentTime = 0
    createMediaStreamSource = vi.fn(() => {
      if (options.failMediaStreamSource) throw new Error('Web Audio source unavailable')
      return {
        context: this,
        connect: vi.fn(),
        disconnect: vi.fn(),
      }
    })
    createGain = vi.fn(() => ({
      context: this,
      connect: vi.fn(),
      disconnect: vi.fn(),
      gain: {
        value: 1,
        cancelScheduledValues: vi.fn(),
        setValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
    }))
    createAnalyser = vi.fn(() => ({
      fftSize: 2048,
      disconnect: vi.fn(),
      getFloatTimeDomainData: vi.fn((samples: Float32Array) => { samples.fill(receivedSample) }),
    }))
    createDynamicsCompressor = vi.fn(() => ({
      connect: vi.fn(),
      disconnect: vi.fn(),
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
    }))
    createMediaStreamDestination = vi.fn(() => ({
      connect: vi.fn(),
      disconnect: vi.fn(),
      stream: new MediaStream([mediaTrack('audio', 'mixed-output', { stop: vi.fn() })]),
    }))
    resume = vi.fn(async () => { this.state = 'running' })
    suspend = vi.fn(async () => { this.state = 'suspended' })
    close = vi.fn(async () => { this.state = 'closed' })

    constructor() {
      instances.push(this)
    }
  }

  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    value: MockAudioContext,
  })
  restoreAudioContextMock = () => {
    if (original) Object.defineProperty(window, 'AudioContext', original)
    else delete (window as Window & { AudioContext?: typeof AudioContext }).AudioContext
  }
  return instances
}

function voiceState(overrides?: Record<string, unknown>): UseLiveKitVoiceState {
  return {
    joinedChannelId: voiceChannel.id,
    isJoining: false,
    microphoneUnavailable: false,
    localStream: new MediaStream([mediaTrack('audio', 'local-mic')]),
    screenStream: null,
    isScreenSharing: false,
    cameraStream: null,
    cameraFacingMode: 'user',
    canSwitchCamera: false,
    remoteStreams: new Map<string, MediaStream>(),
    remoteScreenTrackIds: new Set<string>(),
    watchedRemoteScreenPeerIds: new Set<string>(),
    stalledRemoteScreenPeerIds: new Set<string>(),
    loweredRemoteVideos: new Map(),
    lastJoinMs: null,
    lastError: null,
    livekit: {
      roomState: 'connected',
      participants: 2,
      remoteStreams: 0,
    },
    diagnostics: {
      enabled: false,
      voiceMode: 'voice_activity',
    },
    ...overrides,
  }
}

function renderActiveCallBar(
  overrides?: Record<string, unknown>,
  options: { activeChannelId?: string | null } = {},
) {
  const setRemoteMicrophonePlaybackMuted = vi.fn<(muted: boolean) => void>()
  const voice = {
    state: voiceState(overrides),
    joinVoice: vi.fn(async (channelId: string) => { voice.state.joinedChannelId = channelId }),
    moveVoice: vi.fn().mockResolvedValue(undefined),
    leaveVoice: vi.fn(),
    startScreenShare: vi.fn().mockResolvedValue({ hasAudio: true, audioPublished: true }),
    stopScreenShare: vi.fn(),
    setScreenShareQuality: vi.fn().mockResolvedValue(undefined),
    startCamera: vi.fn(),
    stopCamera: vi.fn(),
    switchCamera: vi.fn().mockResolvedValue(undefined),
    setVoiceControls: vi.fn(),
    enableMicrophone: vi.fn(),
    setRemoteMicrophonePlaybackMuted,
    setRemoteMediaSubscribed: vi.fn(),
    setEnlargedCamera: vi.fn(),
    retryRemoteScreenShare: vi.fn(),
    isRemoteParticipantSpeaking: vi.fn(() => false),
    playVoiceCue: vi.fn(),
  }
  setRemoteMicrophonePlaybackMuted.mockImplementation((muted) => {
    setRemoteMicrophoneStreamsPlaybackMuted(voice.state.remoteStreams.values(), muted)
  })

  vi.mocked(useLiveKitVoice).mockReturnValue(voice as unknown as ReturnType<typeof useLiveKitVoice>)

  const result = render(
    <MemoryRouter>
      <ActiveCallBar
        selectedVoiceChannelId={voiceChannel.id}
        activeChannelId={options.activeChannelId ?? voiceChannel.id}
      />
    </MemoryRouter>
  )

  return { ...result, voice }
}

describe('ActiveCallBar regressions', () => {
  it('uncovers the call when its place is pressed under the open channel list of a phone', () => {
    renderActiveCallBar({})
    act(() => useAppStore.getState().setMobileSidebarPanel('channels'))
    fireEvent.click(screen.getByRole('button', { name: /^Return to / }))
    expect(useAppStore.getState().mobileSidebarPanel).toBe('none')
    act(() => useAppStore.setState({ activeServerId: null }))
  })

  it.each([
    { message: 'WebSocket is not connected', title: 'Voice service reconnecting' },
    { message: 'CONNECTION_ERROR: token request failed', title: 'Voice server unreachable' },
  ])(
    'reports each explicit retry of the same connection failure: $message',
    async ({ message, title }) => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
      const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream')
        .mockImplementation(async () => new MediaStream([new MediaStreamTrack()]))
      try {
        const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
        voice.joinVoice.mockRejectedValue(new Error(message))
        const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
        await act(async () => { await expect(join(voiceChannel.id)).rejects.toThrow(message) })
        const firstToast = useToastStore.getState().toasts[0]
        expect(firstToast.title).toBe(title)
        act(() => useToastStore.getState().dismissToast(firstToast.id))
        expect(useToastStore.getState().toasts).toHaveLength(0)

        await act(async () => { await expect(join(voiceChannel.id)).rejects.toThrow(message) })
        expect(voice.joinVoice).toHaveBeenCalledTimes(2)
        expect(useToastStore.getState().toasts).toHaveLength(1)
        const retryToast = useToastStore.getState().toasts[0]
        expect(retryToast.title).toBe(title)
        expect(retryToast.id).not.toBe(firstToast.id)

        await act(async () => { await expect(join(voiceChannel.id)).rejects.toThrow(message) })
        expect(voice.joinVoice).toHaveBeenCalledTimes(3)
        expect(useToastStore.getState().toasts).toHaveLength(1)
        expect(useToastStore.getState().toasts[0].id).toBe(retryToast.id)
        // The channel view offers to try again until the next attempt starts.
        expect(useAppStore.getState().voiceJoinFailedChannelId).toBe(voiceChannel.id)
      } finally {
        capture.mockRestore()
        useAppStore.setState({ voiceJoinFailedChannelId: null })
      }
    },
  )

  it('shows how long the join took next to the ping during the call', () => {
    useVoiceNetworkStore.getState().setPingMs(7.4)
    renderActiveCallBar({ lastJoinMs: 1340 })
    const place = screen.getByRole('button', { name: 'Return to Voxpery / General' })
    expect(place).toHaveAccessibleDescription('Voice ping: 7 ms. Joined in 1.3 s.')

    // A new sample redraws the line; a sample that shows the same value changes nothing.
    act(() => useVoiceNetworkStore.getState().setPingMs(42.2))
    expect(place).toHaveAccessibleDescription('Voice ping: 42 ms. Joined in 1.3 s.')
    const state = useVoiceNetworkStore.getState()
    state.setPingMs(41.8)
    expect(useVoiceNetworkStore.getState()).toBe(state)
    act(() => useVoiceNetworkStore.getState().setPingMs(null))
  })

  it('cancels a connecting join from the voice channel view', () => {
    const { voice } = renderActiveCallBar({ joinedChannelId: null, isJoining: true, localStream: null })
    const cancel = (window as Window & { __voxperyCancelVoiceJoin?: () => void }).__voxperyCancelVoiceJoin!
    act(() => cancel())
    expect(voice.leaveVoice).toHaveBeenCalledOnce()
  })

  for (const [label, error] of [
    ['denied', new DOMException('Denied', 'NotAllowedError')],
    ['missing', new DOMException('Requested device not found', 'NotFoundError')],
    ['busy', new DOMException('Could not start audio source', 'NotReadableError')],
  ] as const) {
    it(`joins as a listener when the microphone is ${label} and turns it on later without rejoining`, async () => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
      const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream').mockRejectedValueOnce(error)
      try {
        const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null, microphoneUnavailable: true })
        const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
        await act(async () => { await join('voice-listen') })
        expect(voice.joinVoice).toHaveBeenCalledWith('voice-listen', { listenOnly: true })
        expect(screen.getByRole('status', { name: 'Joined as a listener' })).toBeVisible()
        expect(screen.queryByRole('alert', { name: 'Microphone access required' })).not.toBeInTheDocument()

        fireEvent.click(screen.getByRole('button', { name: 'Turn on microphone' }))
        await waitFor(() => expect(voice.enableMicrophone).toHaveBeenCalledTimes(1))
        await waitFor(() => expect(voice.setVoiceControls).toHaveBeenCalledWith(false, false, false))
        await waitFor(() => expect(screen.queryByRole('status', { name: 'Joined as a listener' })).not.toBeInTheDocument())
      } finally {
        capture.mockRestore()
      }
    })
  }

  it('gives back the own mute choice after leaving a call joined as a listener', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
    const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream')
      .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    try {
      const { voice, rerender } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
      const view = () => <MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>
      voice.joinVoice.mockImplementation(async () => {
        voice.state.joinedChannelId = voiceChannel.id
        voice.state.microphoneUnavailable = true
      })
      const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
      await act(async () => { await join(voiceChannel.id) })
      rerender(view())
      expect(voice.joinVoice).toHaveBeenCalledWith(voiceChannel.id, { listenOnly: true })
      expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeInTheDocument()

      voice.state.joinedChannelId = null
      voice.state.microphoneUnavailable = false
      rerender(view())
      expect(voice.setVoiceControls).toHaveBeenLastCalledWith(false, false, false)
    } finally {
      capture.mockRestore()
    }
  })

  it('keeps a server-muted listener in listener mode and says why the microphone stays off', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
    const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream')
      .mockRejectedValueOnce(new DOMException('Denied', 'NotAllowedError'))
    try {
      const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null, microphoneUnavailable: true })
      vi.mocked(voice.enableMicrophone).mockRejectedValueOnce(new MicrophoneBlockedError())
      const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
      await act(async () => { await join('voice-listen') })
      fireEvent.click(screen.getByRole('button', { name: 'Turn on microphone' }))
      await waitFor(() => expect(voice.enableMicrophone).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(screen.getByRole('status', { name: 'Joined as a listener' })).toHaveTextContent('You are muted by the server.'))
      expect(voice.setVoiceControls).not.toHaveBeenCalledWith(false, false, false)
    } finally {
      capture.mockRestore()
    }
  })

  it('keeps the listener notice with the reason when the microphone is still unavailable', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
    const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream')
      .mockRejectedValueOnce(new DOMException('Requested device not found', 'NotFoundError'))
    try {
      const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null, microphoneUnavailable: true })
      vi.mocked(voice.enableMicrophone).mockRejectedValueOnce(new DOMException('Requested device not found', 'NotFoundError'))
      const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
      await act(async () => { await join('voice-listen') })
      fireEvent.click(screen.getByRole('button', { name: 'Turn on microphone' }))
      await waitFor(() => expect(voice.enableMicrophone).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(screen.getByRole('status', { name: 'Joined as a listener' })).toHaveTextContent('No microphone device detected'))
      expect(voice.setVoiceControls).not.toHaveBeenCalledWith(false, false, false)
    } finally {
      capture.mockRestore()
    }
  })

  it('blocks duplicate captures and stops a capture that resolves after unmount', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
    let grant!: (stream: MediaStream) => void
    const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream').mockImplementation(() => new Promise((resolve) => { grant = resolve }))
    const stream = new MediaStream([new MediaStreamTrack()])
    const stop = vi.spyOn(stream.getAudioTracks()[0], 'stop')
    const { voice, unmount } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
    const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
    let pending!: Promise<void>
    act(() => { pending = join('voice-1') })
    await expect(join('voice-2')).rejects.toThrow('already in progress')
    unmount()
    await act(async () => { grant(stream); await pending })
    expect(stop).toHaveBeenCalled()
    expect(voice.joinVoice).not.toHaveBeenCalled()
    capture.mockRestore()
  })

  it('reports unsupported WebRTC before asking for microphone permission', async () => {
    vi.mocked(isBrowserSupported).mockReturnValueOnce(false)
    const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream')
    renderActiveCallBar({ joinedChannelId: null, localStream: null })
    const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
    await act(async () => { await expect(join('voice-1')).rejects.toThrow('WebRTC') })
    expect(capture).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert', { name: 'Microphone access required' })).not.toBeInTheDocument()
    capture.mockRestore()
  })

  it('does not join an obsolete channel when capture resolves after navigation', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
    let grant!: (stream: MediaStream) => void
    const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream').mockImplementation(() => new Promise((resolve) => { grant = resolve }))
    const stream = new MediaStream([new MediaStreamTrack()])
    const stop = vi.spyOn(stream.getAudioTracks()[0], 'stop')
    const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
    const join = (window as Window & { __voxperyJoinVoice?: (id: string) => Promise<void> }).__voxperyJoinVoice!
    let pending!: Promise<void>
    act(() => { pending = join(voiceChannel.id) })
    act(() => useAppStore.getState().setActiveChannel('another-channel'))
    await act(async () => { grant(stream); await pending })
    expect(stop).toHaveBeenCalled()
    expect(voice.joinVoice).not.toHaveBeenCalled()
    capture.mockRestore()
  })
  it('shows the idle content instead of call controls while not in voice', () => {
    const { container, rerender } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
    rerender(<MemoryRouter><ActiveCallBar selectedVoiceChannelId={null} activeChannelId={null} idle={<p>Join cards</p>} /></MemoryRouter>)
    expect(screen.getByText('Join cards')).toBeVisible()
    expect(container.querySelector('.active-call-bar')).toBeNull()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('restores the previous mute choice after deafen', () => {
    const { voice } = renderActiveCallBar()
    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }))
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, false, false)
    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, true, false)
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toHaveClass('is-off')
    expect(screen.getByRole('button', { name: 'Undeafen' })).toHaveClass('is-off')
    fireEvent.click(screen.getByRole('button', { name: 'Undeafen' }))
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, false, false)
    fireEvent.click(screen.getByRole('button', { name: 'Unmute microphone' }))
    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undeafen' }))
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(false, false, false)
  })

  it('keeps deafen and mute for the next call', async () => {
    const { voice, rerender } = renderActiveCallBar()
    const view = () => <MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>
    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Leave voice channel' })) })
    expect(voice.leaveVoice).toHaveBeenCalledOnce()
    voice.state.joinedChannelId = null
    voice.state.localStream = null
    rerender(view())
    expect(screen.queryByRole('button', { name: 'Undeafen' })).not.toBeInTheDocument()

    const mic = mediaTrack('audio', 'joined-muted-mic')
    voice.state.joinedChannelId = voiceChannel.id
    voice.state.localStream = new MediaStream([mic])
    rerender(view())
    expect(mic.enabled).toBe(false)
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, true, false)
    fireEvent.click(screen.getByRole('button', { name: 'Undeafen' }))
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(false, false, false)
  })

  it('joins muted from the first moment and gives the own mute choice back on leave', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
    const mic = mediaTrack('audio', 'muted-join-mic')
    const stream = new MediaStream([mic])
    const { voice, rerender } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
    const view = () => <MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>
    const capture = vi.spyOn(voiceDevices, 'getPreferredMicrophoneStream').mockImplementation(async () => {
      expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, false, false)
      return stream
    })
    voice.joinVoice.mockImplementation(async () => {
      voice.state.joinedChannelId = voiceChannel.id
      voice.state.localStream = stream
    })
    try {
      const join = (window as VoiceWindow).__voxperyJoinVoice!
      // Another page may be opened meanwhile: this join is not tied to the channel on screen.
      await act(async () => {
        const pending = join(voiceChannel.id, { muted: true, inPlace: true })
        useAppStore.getState().setActiveChannel('another-channel')
        await pending
      })
      rerender(view())
      expect(voice.joinVoice).toHaveBeenCalledWith(voiceChannel.id, { preflightStream: stream })
      expect(mic.enabled).toBe(false)
      expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeEnabled()

      voice.state.joinedChannelId = null
      voice.state.localStream = null
      rerender(view())
      expect(voice.setVoiceControls).toHaveBeenLastCalledWith(false, false, false)
    } finally {
      capture.mockRestore()
    }
  })

  it('gives the own mute choice back when a muted join fails', async () => {
    vi.mocked(isBrowserSupported).mockReturnValueOnce(false)
    const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
    const join = (window as VoiceWindow).__voxperyJoinVoice!
    await act(async () => { await expect(join('voice-1', { muted: true })).rejects.toThrow('WebRTC') })
    expect(voice.setVoiceControls.mock.calls).toEqual([[true, false, false], [false, false, false]])
  })

  it('leaves the call from the page of another voice channel', async () => {
    const { voice } = renderActiveCallBar({ joinedChannelId: 'voice-elsewhere' })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Leave voice channel' })) })
    expect(voice.leaveVoice).toHaveBeenCalledOnce()
    expect(voice.moveVoice).not.toHaveBeenCalled()
  })

  it('shows the ping on hover and on a long press, and by itself when it is high', () => {
    vi.useFakeTimers()
    try {
      useVoiceNetworkStore.getState().setPingMs(50)
      renderActiveCallBar()
      const place = screen.getByRole('button', { name: 'Return to Voxpery / General' })
      const ping = place.querySelector('.voice-place-ping')!
      const point = (type: 'pointerOver' | 'pointerOut' | 'pointerDown' | 'pointerUp', pointerType: string) => {
        const event = createEvent[type](place)
        Object.defineProperty(event, 'pointerType', { value: pointerType })
        fireEvent(place, event)
      }
      expect(ping).toHaveClass('is-hidden')
      expect(ping).toHaveTextContent('50 ms')
      point('pointerOver', 'mouse')
      expect(ping).not.toHaveClass('is-hidden')
      point('pointerOut', 'mouse')
      expect(ping).toHaveClass('is-hidden')

      point('pointerDown', 'touch')
      act(() => { vi.advanceTimersByTime(400) })
      expect(ping).not.toHaveClass('is-hidden')
      point('pointerUp', 'touch')
      fireEvent.click(place)
      expect(useAppStore.getState().activeServerId).not.toBe(server.id)
      act(() => { vi.advanceTimersByTime(1900) })
      expect(ping).not.toHaveClass('is-hidden')
      act(() => { vi.advanceTimersByTime(200) })
      expect(ping).toHaveClass('is-hidden')
      fireEvent.click(place)
      expect(useAppStore.getState().activeServerId).toBe(server.id)

      act(() => useVoiceNetworkStore.getState().setPingMs(130))
      expect(ping).not.toHaveClass('is-hidden')
      expect(place.querySelector('.voice-place-line')).toHaveClass('is-fair')
    } finally {
      vi.useRealTimers()
      act(() => useVoiceNetworkStore.getState().setPingMs(null))
    }
  })

  it('locks audio preferences while joining to avoid changing the capture mid-connection', () => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.mute, 'F9')
    const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null, isJoining: true })
    expect(screen.getByRole('button', { name: 'Mute microphone' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Deafen' })).toBeDisabled()
    fireEvent.keyDown(window, { code: 'F9' })
    fireEvent(window, new Event(VOICE_SHORTCUT_EVENTS.mute))
    expect(voice.setVoiceControls).not.toHaveBeenCalled()
  })

  it('cancels a voice join that is still connecting when leave is pressed', async () => {
    const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null, isJoining: true })
    const leave = screen.getByRole('button', { name: 'Leave voice channel' })
    expect(leave).toBeEnabled()
    await act(async () => { fireEvent.click(leave) })
    expect(voice.leaveVoice).toHaveBeenCalledOnce()
    expect(voice.joinVoice).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toEqual([])
  })

  afterEach(() => {
    restoreAudioContextMock?.()
    restoreAudioContextMock = null
  })

  beforeEach(() => {
    localStorage.clear()
    setVoiceShortcutCaptureActive(false)
    vi.clearAllMocks()
    mockMobileViewport(false)
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia: vi.fn() } })
    useToastStore.setState({ toasts: [] })
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    Object.defineProperty(HTMLMediaElement.prototype, 'play', {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    })
    useAuthStore.setState({
      token: 'token',
      user: localUser,
      loggingOut: false,
    })
    useAppStore.setState({
      servers: [server],
      channels: [voiceChannel],
      channelsByServerId: { [server.id]: [voiceChannel] },
      members,
      voiceStates: {
        [localUser.id]: voiceChannel.id,
        'peer-1': voiceChannel.id,
      },
      voiceControls: {},
      voiceSpeakingUserIds: [],
      voiceLocalSpeaking: false,
    })
  })

  it('drops a departed participant stream as soon as the voice state says they left', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    expect(container.querySelector('.remote-screen-preview')).not.toBeNull()

    // The server reports the departure before LiveKit notices it; LiveKit still holds the track.
    act(() => {
      useAppStore.getState().setVoiceState('peer-1', null)
    })

    expect(container.querySelector('.remote-screen-preview')).toBeNull()
  })

  it('shows a reused track as what it carries now after camera and screen switches', () => {
    const reused = mediaTrack('video', 'reused-track', { label: 'video' })
    const screenAudio = mediaTrack('audio', 'reused-screen-audio')
    markRemoteAudioTrackSource(screenAudio, 'screen')
    markRemoteVideoTrackSource(reused, 'camera')
    markRemoteVideoTrackSource(reused, 'screen')
    useAppStore.getState().setVoiceControl('peer-1', false, false, true)

    const { container, unmount } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([reused, screenAudio])]]),
      remoteScreenTrackIds: new Set(['reused-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    expect(container.querySelector('.screen-share-info-text')?.textContent).toContain('Screen share')
    expect(container.querySelector('.screen-share-volume-container')).not.toBeNull()
    expect(screen.queryByText('Connecting to stream')).toBeNull()
    unmount()

    markRemoteVideoTrackSource(reused, 'camera')
    useAppStore.getState().setVoiceControl('peer-1', false, false, false)
    const { container: cameraView } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([reused])]]),
      remoteScreenTrackIds: new Set(),
      watchedRemoteScreenPeerIds: new Set(),
    })

    // A camera tile says who it shows, a stream also what it is.
    expect(cameraView.querySelector('.screen-share-info-text')?.textContent).toBe('admin')
    expect(cameraView.querySelector('.screen-share-volume-container')).toBeNull()
  })

  it('shows the stream volume control only while the watched stream carries sound', () => {
    const screenVideo = mediaTrack('video', 'silent-screen')
    const micTrack = mediaTrack('audio', 'peer-mic')
    markRemoteAudioTrackSource(micTrack, 'voice')
    const watching = (tracks: MediaStreamTrack[]) => ({
      remoteStreams: new Map([['peer-1', new MediaStream(tracks)]]),
      remoteScreenTrackIds: new Set(['silent-screen']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    const { container, voice, rerender } = renderActiveCallBar(watching([screenVideo, micTrack]))
    const renderAgain = () => rerender(<MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>)

    // A silent share (the microphone is not stream sound): no volume control.
    expect(container.querySelector('.remote-screen-preview')).not.toBeNull()
    expect(container.querySelector('.screen-share-volume-container')).toBeNull()

    const screenAudio = mediaTrack('audio', 'late-screen-audio')
    markRemoteAudioTrackSource(screenAudio, 'screen')
    voice.state = voiceState(watching([screenVideo, micTrack, screenAudio])) as typeof voice.state
    renderAgain()
    expect(container.querySelector('.screen-share-volume-container')).not.toBeNull()

    Object.defineProperty(screenAudio, 'readyState', { configurable: true, value: 'ended' })
    renderAgain()
    expect(container.querySelector('.screen-share-volume-container')).toBeNull()
  })

  it('requires an explicit action before subscribing to an available screen share', () => {
    useAppStore.getState().setVoiceControl('peer-1', false, false, true)

    const { voice } = renderActiveCallBar()

    fireEvent.click(screen.getByRole('button', { name: 'Watch stream' }))

    expect(voice.setRemoteMediaSubscribed).toHaveBeenCalledWith('peer-1', 'screen', true)
  })

  it('brings a stream that starts to be watched into focus', () => {
    useAppStore.getState().setVoiceControl('peer-1', false, false, true)
    const { container, voice, rerender } = renderActiveCallBar()
    const button = screen.getByRole('button', { name: 'Watch stream' })
    voice.state = voiceState({
      remoteStreams: new Map([['peer-1', new MediaStream([mediaTrack('video', 'screen-track')])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    }) as typeof voice.state
    fireEvent.click(button)
    rerender(<MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>)
    expect(container.querySelector('.screen-share-stage')).toHaveClass('screen-share-stage--theater')
    expect(container.querySelector('.is-theater-focused')).toHaveClass('voice-stage-stream-tile')
  })

  it('stops only the viewer subscription for a watched screen share', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const remoteStream = new MediaStream([screenTrack])

    const { voice } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', remoteStream]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    fireEvent.click(screen.getByTitle('Stop watching'))

    expect(voice.setRemoteMediaSubscribed).toHaveBeenCalledWith('peer-1', 'screen', false)
    expect(voice.leaveVoice).not.toHaveBeenCalled()
  })

  it('attaches a watched stream before its picture arrives and offers a way out', () => {
    // LiveKit asks for the picture only while a video element shows the track.
    const pending = {
      remoteStreams: new Map([['peer-1', new MediaStream([mediaTrack('video', 'screen-track', { muted: true })])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    }
    const { container, voice, rerender } = renderActiveCallBar(pending)
    const video = container.querySelector('.remote-screen-preview video')
    expect(video).not.toBeNull()
    expect(screen.getByText('Connecting to stream')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    fireEvent.click(within(container.querySelector<HTMLElement>('.voice-stage-connecting')!).getByRole('button', { name: 'Stop watching' }))
    expect(voice.setRemoteMediaSubscribed).toHaveBeenCalledWith('peer-1', 'screen', false)

    const renderAgain = (overrides: Record<string, unknown>) => {
      voice.state = voiceState({ ...pending, ...overrides })
      rerender(<MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>)
    }
    renderAgain({ stalledRemoteScreenPeerIds: new Set(['peer-1']) })
    expect(screen.getByText('The picture is not arriving')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(voice.retryRemoteScreenShare).toHaveBeenCalledWith('peer-1')

    renderAgain({ remoteStreams: new Map([['peer-1', new MediaStream([mediaTrack('video', 'screen-track')])]]) })
    expect(container.querySelector('.voice-stage-connecting')).toBeNull()
    expect(container.querySelector('.remote-screen-preview video')).toBe(video)
  })

  it('attaches a camera without a picture unseen, without a tile of its own', () => {
    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([mediaTrack('video', 'camera-track', { muted: true, label: 'camera' })])]]),
    })
    expect(container.querySelector('.voice-stage-pending-camera video')).not.toBeNull()
    expect(container.querySelector('.remote-screen-preview')).toBeNull()
  })

  it('keeps a watched screen share available as a mini player outside the voice view', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const { container, voice, rerender } = renderActiveCallBar(
      {
        remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
        remoteScreenTrackIds: new Set(['screen-track']),
        watchedRemoteScreenPeerIds: new Set(['peer-1']),
      },
      { activeChannelId: 'text-1' },
    )

    expect(container.querySelector('.screen-share-stage')).toBeNull()
    expect(screen.getByRole('button', { name: "Return to admin's stream" })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: "Return to admin's stream" }))
    expect(useAppStore.getState().activeChannelId).toBe(voiceChannel.id)

    rerender(
      <MemoryRouter>
        <ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} />
      </MemoryRouter>,
    )
    expect(container.querySelector('.screen-share-stage')).toHaveClass('screen-share-stage--theater')
    expect(voice.setRemoteMediaSubscribed).not.toHaveBeenCalled()
  })

  it.each(['screen', 'camera', 'both'] as const)('replaces the remote empty avatar with %s media without changing participant count', (mode) => {
    const tracks = [
      ...(mode !== 'camera' ? [mediaTrack('video', 'screen-track')] : []),
      ...(mode !== 'screen' ? [mediaTrack('video', 'camera-track', { label: 'webcam' })] : []),
    ]
    const { container, voice } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream(tracks)]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    const stage = container.querySelector('.screen-share-stage')!
    expect(stage).toHaveAttribute('data-participant-count', '2')
    expect(stage.querySelectorAll('.voice-stage-tile')).toHaveLength(1)
    expect(stage.querySelectorAll('.voice-stage-share-tile')).toHaveLength(mode === 'both' ? 2 : 1)
    expect(stage.querySelector('.voice-stage-tile')).toHaveTextContent('cooluser')
    expect(voice.setRemoteMediaSubscribed).not.toHaveBeenCalled()
  })

  it('puts an unwatched stream over the people and watches it in its place', () => {
    useAppStore.setState({ members: members.map(member => ({ ...member, avatar_url: member.user_id === 'peer-1' ? 'https://example.test/admin-avatar.png' : null })) })
    useAppStore.getState().setVoiceControl('peer-1', false, false, true)
    const { container } = renderActiveCallBar()
    expect(container.querySelector('.screen-share-stage')).toHaveClass('screen-share-stage--offers')
    expect(container.querySelectorAll('.voice-stage-tile')).toHaveLength(2)
    expect(screen.getByText('admin is sharing their screen')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Watch stream' })).toBeVisible()
    expect(screen.getByRole('img', { name: "admin's profile" })).toHaveAttribute('src', resolveAvatarUrl('https://example.test/admin-avatar.png'))
    expect(container.querySelector('.screen-share-stage')).toHaveAttribute('data-participant-count', '2')
  })

  it('retains the camera owner photo when hiding camera, without restoring a duplicate card', () => {
    useAppStore.setState({ members: members.map(member => ({ ...member, avatar_url: member.user_id === 'peer-1' ? 'https://example.test/admin-avatar.png' : null })) })
    const { container } = renderActiveCallBar({ remoteStreams: new Map([['peer-1', new MediaStream([mediaTrack('video', 'camera-track', { label: 'webcam' })])]]) })
    expect(screen.getByRole('img', { name: "admin's profile" })).toHaveAttribute('src', resolveAvatarUrl('https://example.test/admin-avatar.png'))
    fireEvent.click(screen.getByTitle('Hide camera'))
    expect(container.querySelector('.voice-stage-hidden-media-tile')).toHaveTextContent('Camera hidden')
    expect(screen.getByRole('img', { name: "admin's profile" })).toHaveAttribute('src', resolveAvatarUrl('https://example.test/admin-avatar.png'))
    expect(container.querySelectorAll('.voice-stage-tile')).toHaveLength(1)
  })

  it('says that the call is reconnecting until it is connected again', () => {
    const { container, voice, rerender } = renderActiveCallBar()
    const show = (roomState: string) => {
      voice.state = voiceState({ livekit: { roomState, participants: 2, remoteStreams: 0 } }) as typeof voice.state
      rerender(<MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>)
    }
    expect(container.querySelector('.voice-stage-reconnecting')).toBeNull()

    show('reconnecting')
    expect(container.querySelector('.voice-stage-reconnecting')).toHaveTextContent('Others cannot hear you right now.')
    expect(screen.getByRole('button', { name: /Return to/ })).toHaveAccessibleDescription('Reconnecting…')
    expect(container.querySelector('.active-call-bar')).toHaveClass('active-call-bar--reconnecting')
    expect(container.querySelectorAll('.voice-stage-tile')).toHaveLength(2)

    show('connected')
    expect(container.querySelector('.voice-stage-reconnecting')).toBeNull()
    expect(container.querySelector('.active-call-bar')).not.toHaveClass('active-call-bar--reconnecting')
  })

  it('restores the remote avatar when the last media track stops', () => {
    const { container, voice, rerender } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([mediaTrack('video', 'screen-track')])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    expect(container.querySelectorAll('.voice-stage-tile')).toHaveLength(1)
    voice.state = voiceState() as typeof voice.state
    rerender(<MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>)
    expect(container.querySelectorAll('.voice-stage-tile')).toHaveLength(2)
    expect(container.querySelector('.screen-share-stage')).toHaveAttribute('data-participant-count', '2')
  })

  it.each([false, true])('does not duplicate the local sharing user with camera enabled: %s', (camera) => {
    const { container } = renderActiveCallBar({
      isScreenSharing: true,
      screenStream: new MediaStream([mediaTrack('video', 'local-screen')]),
      cameraStream: camera ? new MediaStream([mediaTrack('video', 'local-camera', { label: 'webcam' })]) : null,
    })
    const stage = container.querySelector('.screen-share-stage')!
    expect(stage.querySelectorAll('.voice-stage-tile')).toHaveLength(1)
    expect(stage.querySelector('.voice-stage-tile')).toHaveTextContent('admin')
    expect(stage.querySelectorAll('.voice-stage-share-tile')).toHaveLength(camera ? 2 : 1)
    expect(stage).toHaveAttribute('data-participant-count', '2')
  })

  it('pauses only the local screen preview and says the stream is still running', () => {
    const screenStream = new MediaStream([mediaTrack('video', 'local-screen')])
    const { container } = renderActiveCallBar({ isScreenSharing: true, screenStream })
    const tile = () => container.querySelector('.voice-stage-share-tile')!
    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }))
    expect(tile().querySelector('video')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Pause preview' }))

    expect(tile().querySelector('video')).toBeNull()
    expect(screen.getByText('Your stream is still running')).toBeInTheDocument()
    expect(screenStream.getVideoTracks()).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Resume preview' }))

    expect(tile().querySelector('video')).not.toBeNull()
    expect(screen.queryByText('Your stream is still running')).toBeNull()
  })

  it.each(['monitor', 'window'])('starts a %s share with the preview off, and keeps the choice across stream refreshes', (displaySurface) => {
    const capture = (id: string) => mediaTrack('video', id, {
      getSettings: () => ({ displaySurface, width: 1920, height: 1080 }),
    } as Partial<MediaStreamTrack>)
    const firstCapture = capture('capture-1')
    const { container, voice, rerender } = renderActiveCallBar({ isScreenSharing: true, screenStream: new MediaStream([firstCapture]) })
    const tile = () => container.querySelector('.voice-stage-share-tile')!
    const showCapture = (track: MediaStreamTrack) => {
      voice.state = voiceState({ isScreenSharing: true, screenStream: new MediaStream([track]) }) as typeof voice.state
      rerender(<MemoryRouter><ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} /></MemoryRouter>)
    }

    expect(tile().querySelector('video')).toBeNull()
    expect(screen.getByText('Your preview is off to save resources. Viewers see your stream as usual.')).toBeInTheDocument()

    // The hook wraps the same capture in a new stream whenever it refreshes; the preview stays off.
    showCapture(firstCapture)
    expect(tile().querySelector('video')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }))
    expect(tile().querySelector('video')).not.toBeNull()
    showCapture(firstCapture)
    expect(tile().querySelector('video')).not.toBeNull()

    // The choice belongs to this share; the next one starts with the preview off again.
    showCapture(capture('capture-2'))
    expect(tile().querySelector('video')).toBeNull()
  })

  it('removes the mini player immediately when the viewer stops watching', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const { voice } = renderActiveCallBar(
      {
        remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
        remoteScreenTrackIds: new Set(['screen-track']),
        watchedRemoteScreenPeerIds: new Set(['peer-1']),
      },
      { activeChannelId: 'text-1' },
    )

    fireEvent.click(screen.getByRole('button', { name: "Stop watching admin's screen share" }))

    expect(voice.setRemoteMediaSubscribed).toHaveBeenCalledWith('peer-1', 'screen', false)
    expect(screen.queryByRole('button', { name: "Return to admin's stream" })).toBeNull()
  })

  it('shows only current channel viewers on an active screen share', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    useAppStore.setState({
      screenShareViewerIdsByPublisherId: {
        'peer-1': [localUser.id],
      },
    })

    renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    expect(screen.getByRole('status', { name: 'Watching: cooluser' })).toBeVisible()

    act(() => {
      useAppStore.getState().clearMediaViewerMembership(localUser.id)
    })

    expect(screen.queryByRole('status', { name: 'Watching: cooluser' })).not.toBeInTheDocument()
  })

  it('counts an enlarged camera as watched, apart from the same person\'s screen share', () => {
    const cameraTrack = mediaTrack('video', 'camera-track', { label: 'webcam' })
    useAppStore.setState({
      voiceControls: { 'peer-1': { muted: false, deafened: false, serverMuted: false, serverDeafened: false, screenSharing: true, cameraOn: true } },
      screenShareViewerIdsByPublisherId: {},
      cameraViewerIdsByPublisherId: {},
    })
    const { container, voice } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([cameraTrack])]]),
    })
    expect(voice.setEnlargedCamera).toHaveBeenLastCalledWith(null)

    fireEvent.click(screen.getByRole('button', { name: 'Focus camera' }))
    expect(voice.setEnlargedCamera).toHaveBeenLastCalledWith('peer-1')

    act(() => { useAppStore.getState().setMediaViewer('screen', 'peer-1', localUser.id, true) })
    expect(container.querySelector('[data-media-kind="camera"] .screen-share-viewers')).toBeNull()
    act(() => { useAppStore.getState().setMediaViewer('camera', 'peer-1', localUser.id, true) })
    expect(container.querySelector('[data-media-kind="camera"] .screen-share-viewers')).toHaveAccessibleName('Watching: cooluser')
    act(() => { useAppStore.getState().clearMediaViewersForPublisher('screen', 'peer-1') })
    expect(container.querySelector('[data-media-kind="camera"] .screen-share-viewers')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Exit focus view' }))
    expect(voice.setEnlargedCamera).toHaveBeenLastCalledWith(null)
  })

  it('knows a portrait camera, and notices when the phone is turned', () => {
    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([mediaTrack('video', 'camera-track', { label: 'webcam' })])]]),
    })
    const video = container.querySelector<HTMLVideoElement>('[data-media-kind="camera"] video')!
    const turn = (width: number, height: number) => {
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: width })
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: height })
      fireEvent(video, new Event('resize'))
    }

    turn(720, 1280)
    expect(video).toHaveAttribute('data-portrait')
    turn(1280, 720)
    expect(video).not.toHaveAttribute('data-portrait')
  })

  it('focuses a watched screen share in the in-app theater view without changing its subscription', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const remoteStream = new MediaStream([screenTrack])
    const { container, voice } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', remoteStream]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    fireEvent.click(screen.getByRole('button', { name: 'Focus stream' }))

    expect(container.querySelector('.screen-share-stage')).toHaveClass('screen-share-stage--theater')
    expect(container.querySelector('.remote-screen-preview')).toHaveClass('is-theater-focused')
    expect(voice.setRemoteMediaSubscribed).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Exit focus view' }))

    expect(container.querySelector('.screen-share-stage')).not.toHaveClass('screen-share-stage--theater')
    expect(container.querySelector('.remote-screen-preview')).not.toHaveClass('is-theater-focused')
  })

  it('sizes stage tiles to 16:9 frames that fit the measured stage', () => {
    const observers: Array<() => void> = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { observers.push(callback) }
      observe() {}
      disconnect() {}
    })
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('screen-share-stage') ? 1412 : 0
    })
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('screen-share-stage') ? 692 : 0
    })
    try {
      const screenTrack = mediaTrack('video', 'screen-track')
      const { container } = renderActiveCallBar({
        remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
        remoteScreenTrackIds: new Set(['screen-track']),
        watchedRemoteScreenPeerIds: new Set(['peer-1']),
      })
      const stage = container.querySelector<HTMLElement>('.screen-share-stage')!
      act(() => observers.forEach((measure) => measure()))
      const tiles = stage.children.length
      expect(stage.style.gridAutoRows).toMatch(/^\d+px$/)
      // Two tracks per tile, each half a tile without its share of the gap.
      const tileWidth = 2 * parseFloat(stage.style.gridTemplateColumns.match(/([\d.]+)px/)![1])
      expect(tileWidth / parseFloat(stage.style.gridAutoRows)).toBeCloseTo(16 / 9, 1)
      expect(tiles).toBeGreaterThan(0)

      fireEvent.click(screen.getByRole('button', { name: 'Focus stream' }))
      act(() => observers.forEach((measure) => measure()))
      // The participant strip (90px) takes its row under the focused stream.
      expect(stage.style.getPropertyValue('--stage-tile-width')).toBe('1070px')
      expect(stage.style.getPropertyValue('--stage-tile-height')).toBe('602px')
      fireEvent.click(screen.getByRole('button', { name: 'Hide participants' }))
      expect(stage.style.getPropertyValue('--stage-tile-width')).toBe('1230px')
      expect(stage.style.getPropertyValue('--stage-tile-height')).toBe('692px')
    } finally {
      width.mockRestore()
      height.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('keeps a screen share that is not 16:9 in a 16:9 tile like the others, in the grid and focus view', () => {
    const observers: Array<() => void> = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { observers.push(callback) }
      observe() {}
      disconnect() {}
    })
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('screen-share-stage') ? 1412 : 0
    })
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('screen-share-stage') ? 692 : 0
    })
    try {
      const screenTrack = mediaTrack('video', 'screen-track')
      const { container } = renderActiveCallBar({
        remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
        remoteScreenTrackIds: new Set(['screen-track']),
        watchedRemoteScreenPeerIds: new Set(['peer-1']),
      })
      const stage = container.querySelector<HTMLElement>('.screen-share-stage')!
      const tile = () => container.querySelector<HTMLElement>('.remote-screen-preview')!
      act(() => observers.forEach((measure) => measure()))
      const cellWidth = 2 * parseFloat(stage.style.gridTemplateColumns.match(/([\d.]+)px/)![1])
      const cellHeight = parseFloat(stage.style.gridAutoRows)
      expect(cellWidth / cellHeight).toBeCloseTo(16 / 9, 1)

      // A 16:10 screen: the tile keeps its 16:9 cell, and the picture fits inside it uncropped.
      const video = tile().querySelector('video')!
      Object.defineProperty(video, 'videoWidth', { configurable: true, value: 1920 })
      Object.defineProperty(video, 'videoHeight', { configurable: true, value: 1200 })
      act(() => { video.dispatchEvent(new Event('loadedmetadata')) })
      expect(tile().style.width).toBe('')
      expect(tile().style.height).toBe('')

      fireEvent.click(screen.getByRole('button', { name: 'Focus stream' }))
      fireEvent.click(screen.getByRole('button', { name: 'Hide participants' }))
      act(() => observers.forEach((measure) => measure()))
      expect(tile().style.width).toBe('')
      expect(stage.style.getPropertyValue('--stage-tile-width')).toBe('1230px')
      expect(stage.style.getPropertyValue('--stage-tile-aspect')).toBe('1230 / 692')
    } finally {
      width.mockRestore()
      height.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('keeps a participant strip under the focused stream that can be hidden', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    const stage = () => container.querySelector('.screen-share-stage')!

    fireEvent.click(screen.getByRole('button', { name: 'Focus stream' }))
    expect(stage()).toHaveClass('screen-share-stage--theater', 'screen-share-stage--strip')
    // The local participant stays visible in the strip under the focused stream.
    expect(stage().querySelector('.voice-stage-tile')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Hide participants' }))
    expect(stage()).not.toHaveClass('screen-share-stage--strip')
    expect(screen.getByRole('button', { name: 'Show participants' })).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByRole('button', { name: 'Show participants' }))
    expect(stage()).toHaveClass('screen-share-stage--strip')
  })

  it('remembers a hidden participant strip for the next focus', () => {
    localStorage.removeItem('voxpery-focus-strip-visible')
    const screenTrack = mediaTrack('video', 'screen-track')
    const props = {
      remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    }
    try {
      const first = renderActiveCallBar(props)
      fireEvent.click(screen.getByRole('button', { name: 'Focus stream' }))
      fireEvent.click(screen.getByRole('button', { name: 'Hide participants' }))
      first.unmount()

      const { container } = renderActiveCallBar(props)
      fireEvent.click(screen.getByRole('button', { name: 'Focus stream' }))
      expect(container.querySelector('.screen-share-stage')).toHaveClass('screen-share-stage--theater')
      expect(container.querySelector('.screen-share-stage')).not.toHaveClass('screen-share-stage--strip')
    } finally {
      localStorage.removeItem('voxpery-focus-strip-visible')
    }
  })

  it('focuses a camera like a screen share and leaves the focus view with Esc', () => {
    const cameraTrack = mediaTrack('video', 'camera-track', { label: 'webcam' })
    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([cameraTrack])]]),
    })
    const stage = () => container.querySelector('.screen-share-stage')!

    fireEvent.click(screen.getByRole('button', { name: 'Focus camera' }))
    expect(stage()).toHaveClass('screen-share-stage--theater')
    expect(container.querySelector('.remote-screen-preview')).toHaveClass('is-theater-focused')

    // Esc typed in a text field is left to the field.
    const input = document.createElement('input')
    document.body.append(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(stage()).toHaveClass('screen-share-stage--theater')
    input.remove()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(stage()).not.toHaveClass('screen-share-stage--theater')
  })

  it('toggles fullscreen when the focused stream is double-clicked', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    const tile = container.querySelector('.remote-screen-preview') as HTMLElement
    const requestFullscreen = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(tile, 'requestFullscreen', { configurable: true, value: requestFullscreen })

    // Outside the focus view a double-click does nothing.
    fireEvent.doubleClick(tile)
    expect(requestFullscreen).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Focus stream' }))
    fireEvent.doubleClick(tile)
    expect(requestFullscreen).toHaveBeenCalledOnce()
  })

  it('switches directly from browser fullscreen to the in-app focus view', () => {
    const screenTrack = mediaTrack('video', 'screen-track')
    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([screenTrack])]]),
      remoteScreenTrackIds: new Set(['screen-track']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    const tile = container.querySelector('.remote-screen-preview') as HTMLElement

    expect(screen.getByRole('button', { name: 'Focus stream' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Enter fullscreen' })).toBeVisible()

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: tile })
    fireEvent(document, new Event('fullscreenchange'))
    const exitFullscreen = vi.fn().mockImplementation(async () => {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null })
      fireEvent(document, new Event('fullscreenchange'))
    })
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen })

    expect(screen.getByRole('button', { name: 'Switch to focus view' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Switch to focus view' }))

    expect(exitFullscreen).toHaveBeenCalledOnce()
    expect(container.querySelector('.screen-share-stage')).toHaveClass('screen-share-stage--theater')
    expect(container.querySelector('.remote-screen-preview')).toHaveClass('is-theater-focused')
    expect(screen.getByRole('button', { name: 'Exit focus view' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Enter fullscreen' })).toBeVisible()
  })

  it('switches an existing voice session without starting a new microphone preflight', async () => {
    const { voice } = renderActiveCallBar({ joinedChannelId: voiceChannel.id })
    const exposedJoin = (window as Window & {
      __voxperyJoinVoice?: (channelId: string) => Promise<void>
    }).__voxperyJoinVoice

    expect(exposedJoin).toBeDefined()
    await act(async () => {
      await exposedJoin?.('voice-destination')
    })

    expect(voice.moveVoice).toHaveBeenCalledWith('voice-destination')
    expect(voice.joinVoice).not.toHaveBeenCalled()
  })

  it('keeps user volume and stream mute state independent', async () => {
    const micTrack = mediaTrack('audio', 'peer-mic')
    const screenAudioTrack = mediaTrack('audio', 'peer-screen-audio')
    const screenTrack = mediaTrack('video', 'peer-screen-video')
    markRemoteAudioTrackSource(micTrack, 'voice')
    markRemoteAudioTrackSource(screenAudioTrack, 'screen')
    writeRemotePlaybackVolumes({
      'voice:peer-1': 200,
      'screen:peer-1': 0,
    })
    writePreviousScreenPlaybackVolume('peer-1', 40)

    renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([micTrack, screenAudioTrack, screenTrack])]]),
      remoteScreenTrackIds: new Set(['peer-screen-video']),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    expect(screen.getByTitle('Unmute')).toBeVisible()
    writeRemotePlaybackVolumes({
      ...readRemotePlaybackVolumes(),
      'voice:peer-1': 25,
    })
    expect(screen.getByTitle('Unmute')).toBeVisible()
    let volumes = readRemotePlaybackVolumes()
    expect(getRemotePlaybackVolume(volumes, 'voice', 'peer-1')).toBe(25)
    expect(getRemotePlaybackVolume(volumes, 'screen', 'peer-1')).toBe(0)

    fireEvent.click(screen.getByTitle('Unmute'))
    volumes = readRemotePlaybackVolumes()
    expect(getRemotePlaybackVolume(volumes, 'voice', 'peer-1')).toBe(25)
    expect(getRemotePlaybackVolume(volumes, 'screen', 'peer-1')).toBe(40)
  })

  it('uses an isolated preview stream for the local screen share', () => {
    const localScreen = new MediaStream([mediaTrack('video', 'local-screen')])
    const { container } = renderActiveCallBar({
      screenStream: localScreen,
      isScreenSharing: true,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }))

    const preview = container.querySelector('[data-fullscreen-key="screen"] video') as HTMLVideoElement
    expect(preview.srcObject).toBeInstanceOf(MediaStream)
    expect(preview.srcObject).not.toBe(localScreen)
    expect((preview.srcObject as MediaStream).getVideoTracks()).toEqual(localScreen.getVideoTracks())
  })

  it('reasserts remote microphone playback after the macOS share picker returns', async () => {
    const remoteMic = mediaTrack('audio', 'peer-mic')
    const remoteStream = new MediaStream([remoteMic])
    const play = vi.mocked(HTMLMediaElement.prototype.play)

    renderActiveCallBar({
      remoteStreams: new Map([['peer-1', remoteStream]]),
    })
    await act(async () => {
      await Promise.resolve()
    })
    play.mockClear()

    window.dispatchEvent(new Event(SCREEN_SHARE_CAPTURE_READY_EVENT))

    expect(play).toHaveBeenCalledOnce()
  })

  it('plays distinct confirmations when local camera and screen sharing start', async () => {
    const { voice } = renderActiveCallBar()

    fireEvent.click(screen.getByRole('button', { name: 'Turn on camera' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Turn on camera' }).at(-1)!)
    await waitFor(() => expect(voice.playVoiceCue).toHaveBeenCalledWith('camera-start'))

    fireEvent.click(screen.getByRole('button', { name: 'Share screen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose what to share' }))
    await waitFor(() => expect(voice.playVoiceCue).toHaveBeenCalledWith('screen-start'))
  })

  it('offers screen sharing where the browser has it, on phones too', () => {
    mockMobileViewport(true)
    const { unmount } = renderActiveCallBar()
    expect(screen.getByRole('button', { name: 'Share screen' })).toBeEnabled()
    unmount()

    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {} })
    for (const phone of [true, false]) {
      mockMobileViewport(phone)
      const view = renderActiveCallBar()
      expect(screen.getByRole('button', { name: 'Turn on camera' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Share screen' })).toBeNull()
      view.unmount()
    }
  })

  it('treats an intentionally silent screen share as a valid session', async () => {
    const { voice } = renderActiveCallBar()
    voice.startScreenShare.mockResolvedValueOnce({ hasAudio: false, audioPublished: false })

    fireEvent.click(screen.getByRole('button', { name: 'Share screen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose what to share' }))

    await waitFor(() => expect(voice.startScreenShare).toHaveBeenCalledOnce())
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('says when this system cannot add sound to a screen share, at the start and on the sharer\'s tile', async () => {
    const userAgent = vi.spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:144.0) Gecko/20100101 Firefox/144.0')
    try {
      const { voice } = renderActiveCallBar()
      voice.startScreenShare.mockResolvedValueOnce({ hasAudio: false, audioPublished: false })
      fireEvent.click(screen.getByRole('button', { name: 'Share screen' }))
      fireEvent.click(screen.getByRole('button', { name: 'Choose what to share' }))
      await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1))
      expect(useToastStore.getState().toasts[0]).toMatchObject({ level: 'info', title: 'Screen share has no sound' })
      act(() => useToastStore.getState().dismissToast(useToastStore.getState().toasts[0].id))

      const screenStream = new MediaStream([mediaTrack('video', 'local-screen', { label: 'screen' })])
      renderActiveCallBar({ isScreenSharing: true, screenStream })
      expect(screen.getByText('No screen audio on this system')).toBeInTheDocument()
    } finally {
      userAgent.mockRestore()
    }
    cleanup()
    // Chromium engines can add sound, so neither appears there.
    const screenStream = new MediaStream([mediaTrack('video', 'local-screen-2', { label: 'screen' })])
    renderActiveCallBar({ isScreenSharing: true, screenStream })
    expect(screen.queryByText('No screen audio on this system')).not.toBeInTheDocument()
  })

  it('asks for the stream quality before the system picker and remembers it', async () => {
    localStorage.setItem('voxpery-settings-screen-share-quality', 'gaming')
    const { voice } = renderActiveCallBar()

    fireEvent.click(screen.getByRole('button', { name: 'Share screen' }))

    expect(voice.startScreenShare).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Share screen' })
    expect(within(dialog).getByRole('radio', { name: 'Auto, Recommended' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Text and work' }))
    expect(within(dialog).getByRole('radio', { name: 'Text and work' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose what to share' }))

    expect(voice.startScreenShare).toHaveBeenCalledOnce()
    expect(localStorage.getItem('voxpery-screen-share-quality')).toBe('1080p30')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(voice.playVoiceCue).toHaveBeenCalledWith('screen-start'))

    cleanup()
    renderActiveCallBar()
    fireEvent.click(screen.getByRole('button', { name: 'Share screen' }))
    expect(screen.getByRole('radio', { name: 'Text and work' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('lets the sharer change the stream quality from their tile and remembers it', async () => {
    const { voice } = renderActiveCallBar({ isScreenSharing: true, screenStream: new MediaStream([mediaTrack('video', 'window-capture')]) })

    fireEvent.click(screen.getByRole('button', { name: 'Stream quality' }))
    expect(screen.getByRole('menuitemradio', { name: /^Auto/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Slow connection/ }))

    expect(voice.setScreenShareQuality).toHaveBeenCalledWith('720p60')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Stream quality' }))
    expect(screen.getByRole('menuitemradio', { name: /^Slow connection/ })).toHaveAttribute('aria-checked', 'true')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('plays separate confirmations when local camera and screen sharing stop', () => {
    const cameraTrack = mediaTrack('video', 'local-camera')
    const screenTrack = mediaTrack('video', 'local-screen')
    const { voice } = renderActiveCallBar({
      cameraStream: new MediaStream([cameraTrack]),
      screenStream: new MediaStream([screenTrack]),
      isScreenSharing: true,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Turn off camera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop sharing' }))

    expect(voice.stopCamera).toHaveBeenCalledOnce()
    expect(voice.stopScreenShare).toHaveBeenCalledOnce()
    expect(voice.playVoiceCue).toHaveBeenCalledWith('camera-stop')
    expect(voice.playVoiceCue).toHaveBeenCalledWith('screen-stop')
  })

  it('switches between available mobile cameras without stopping the camera', async () => {
    mockMobileViewport(true)
    const cameraTrack = mediaTrack('video', 'local-camera')
    const { voice } = renderActiveCallBar({
      cameraStream: new MediaStream([cameraTrack]),
      cameraFacingMode: 'user',
      canSwitchCamera: true,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Switch to rear camera' }))

    await waitFor(() => expect(voice.switchCamera).toHaveBeenCalledOnce())
    expect(voice.stopCamera).not.toHaveBeenCalled()
  })

  it('keeps mute, deafen, and leave controls wired to the joined voice session', () => {
    const localMic = mediaTrack('audio', 'local-mic')
    const { voice } = renderActiveCallBar({
      localStream: new MediaStream([localMic]),
    })

    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }))

    expect(localMic.enabled).toBe(false)
    expect(voice.setVoiceControls).toHaveBeenCalledWith(true, false, false)
    expect(voice.playVoiceCue).toHaveBeenCalledWith('mute')

    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))

    expect(voice.setVoiceControls).toHaveBeenCalledWith(true, true, false)
    expect(voice.playVoiceCue).toHaveBeenCalledWith('deafen')

    fireEvent.click(screen.getByRole('button', { name: 'Leave voice channel' }))

    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, true, false)
    expect(voice.setVoiceControls).toHaveBeenCalledTimes(2)
    expect(voice.leaveVoice).toHaveBeenCalledOnce()
  })

  it('deafens remote microphones without muting watched screen audio', () => {
    const micTrack = mediaTrack('audio', 'peer-mic')
    const screenAudioTrack = mediaTrack('audio', 'peer-screen-audio')
    markRemoteAudioTrackSource(micTrack, 'voice')
    markRemoteAudioTrackSource(screenAudioTrack, 'screen')

    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([micTrack, screenAudioTrack])]]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    const voiceAudio = container.querySelector('audio[data-remote-audio-kind="mic"]') as HTMLAudioElement | null
    const screenAudio = container.querySelector('audio[data-remote-audio-kind="screen"]') as HTMLAudioElement | null
    if (!voiceAudio || !screenAudio) throw new Error('Remote audio playback elements were not rendered.')

    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))

    expect(voiceAudio.muted).toBe(true)
    expect(screenAudio.muted).toBe(false)
  })

  it('immediately mutes native microphone playback while keeping watched screen audio active', () => {
    const audioContexts = installAudioContextMock()
    const micTrack = mediaTrack('audio', 'peer-mic')
    const screenAudioTrack = mediaTrack('audio', 'peer-screen-audio')
    markRemoteAudioTrackSource(micTrack, 'voice')
    markRemoteAudioTrackSource(screenAudioTrack, 'screen')

    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([micTrack, screenAudioTrack])]]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    expect(audioContexts).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))

    const microphoneOutput = container.querySelector('audio[data-remote-audio-kind="mic"]') as HTMLAudioElement | null
    const screenOutput = container.querySelector('audio[data-remote-audio-kind="screen"]') as HTMLAudioElement | null
    expect(microphoneOutput?.muted).toBe(true)
    expect(screenOutput?.muted).toBe(false)
  })

  it('starts microphone tracks that arrive while deafened at zero gain', () => {
    const audioContexts = installAudioContextMock()
    const { voice, rerender } = renderActiveCallBar()

    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))

    const reconnectingMic = mediaTrack('audio', 'peer-reconnected-mic')
    markRemoteAudioTrackSource(reconnectingMic, 'voice')
    voice.state = voiceState({
      remoteStreams: new Map([['peer-1', new MediaStream([reconnectingMic])]]),
    })
    rerender(
      <MemoryRouter>
        <ActiveCallBar
          selectedVoiceChannelId={voiceChannel.id}
          activeChannelId={voiceChannel.id}
        />
      </MemoryRouter>
    )

    expect(audioContexts).toHaveLength(0)
    const remoteMic = document.querySelector('audio[data-remote-audio-kind="mic"]') as HTMLAudioElement | null
    expect(remoteMic?.muted).toBe(true)
  })

  it('keeps a previously muted microphone suppressed when the same track unmutes after deafen', () => {
    const micTrack = mediaTrack('audio', 'peer-muted-mic', { muted: true })
    markRemoteAudioTrackSource(micTrack, 'voice')
    const remoteStream = new MediaStream([micTrack])
    const { voice, rerender, container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', remoteStream]]),
    })

    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))
    expect(micTrack.enabled).toBe(false)

    Object.assign(micTrack, { muted: false, enabled: true })
    voice.state = voiceState({
      remoteStreams: new Map([['peer-1', remoteStream]]),
    })
    rerender(
      <MemoryRouter>
        <ActiveCallBar
          selectedVoiceChannelId={voiceChannel.id}
          activeChannelId={voiceChannel.id}
        />
      </MemoryRouter>
    )

    const remoteMic = container.querySelector('audio[data-remote-audio-kind="mic"]') as HTMLAudioElement | null
    expect(micTrack.enabled).toBe(false)
    expect(remoteMic?.muted).toBe(true)
    expect(voice.setRemoteMicrophonePlaybackMuted).toHaveBeenLastCalledWith(true)
  })

  it('hides remote speaking indicators while locally deafened and restores them on undeafen', () => {
    useAppStore.setState({ voiceSpeakingUserIds: ['peer-1'] })

    const { container } = renderActiveCallBar()
    const remoteTile = screen.getByText('admin').closest('.voice-stage-tile')
    expect(remoteTile?.querySelector('.voice-stage-avatar')).toHaveClass('is-speaking')
    expect(remoteTile?.querySelector('.voice-stage-name')).toHaveClass('is-speaking')

    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))

    expect(remoteTile?.querySelector('.voice-stage-avatar')).not.toHaveClass('is-speaking')
    expect(remoteTile?.querySelector('.voice-stage-name')).not.toHaveClass('is-speaking')
    expect(useAppStore.getState().voiceSpeakingUserIds).toEqual(['peer-1'])

    fireEvent.click(screen.getByRole('button', { name: 'Undeafen' }))

    expect(container.querySelector('.voice-stage-avatar.is-speaking')).not.toBeNull()
    expect(remoteTile?.querySelector('.voice-stage-name')).toHaveClass('is-speaking')
  })

  it('rings a speaking camera tile and redraws only the speaker when speaking changes', () => {
    const cameraTrack = mediaTrack('video', 'peer-camera', { label: 'video' })
    markRemoteVideoTrackSource(cameraTrack, 'camera')
    const { container } = renderActiveCallBar({ remoteStreams: new Map([['peer-1', new MediaStream([cameraTrack])]]) })
    const ring = () => container.querySelector('.remote-screen-preview .voice-stage-camera-ring')!
    const tile = container.querySelector('.remote-screen-preview')!
    const localTile = screen.getByText(localUser.username).closest('.voice-stage-tile')!

    expect(ring()).not.toHaveClass('is-speaking')
    act(() => useAppStore.getState().setVoiceSpeaking(['peer-1'], false))
    expect(ring()).toHaveClass('is-speaking')
    expect(tile).not.toHaveClass('is-speaking')
    // The tiles themselves stay the same elements: only the ring and the speaker's tile changed.
    expect(container.querySelector('.remote-screen-preview')).toBe(tile)
    expect(screen.getByText(localUser.username).closest('.voice-stage-tile')).toBe(localTile)
    act(() => useAppStore.getState().setVoiceSpeaking([], false))
    expect(ring()).not.toHaveClass('is-speaking')
  })

  it('uses a stable scrollable grid for crowded voice stages', () => {
    const crowdedMembers = Array.from({ length: 7 }, (_, index) => ({
      user_id: index === 0 ? localUser.id : `peer-${index}`,
      username: index === 0 ? localUser.username : `peer${index}`,
      avatar_url: null,
      role: 'member',
      status: 'online',
      role_color: null,
    }))
    useAppStore.setState({
      members: crowdedMembers,
      voiceStates: Object.fromEntries(crowdedMembers.map((member) => [member.user_id, voiceChannel.id])),
    })

    const { container } = renderActiveCallBar()
    const stage = container.querySelector('.screen-share-stage')
    expect(stage).toHaveAttribute('data-stage-density', 'crowded')
    expect(stage).toHaveAttribute('data-stage-columns', '3')
    expect(stage?.querySelectorAll('.voice-stage-tile')).toHaveLength(7)
  })

  it('uses a four-column dense grid for large voice stages', () => {
    const crowdedMembers = Array.from({ length: 12 }, (_, index) => ({
      user_id: index === 0 ? localUser.id : `peer-${index}`,
      username: index === 0 ? localUser.username : `peer${index}`,
      avatar_url: null,
      role: 'member',
      status: 'online',
      role_color: null,
    }))
    useAppStore.setState({
      members: crowdedMembers,
      voiceStates: Object.fromEntries(crowdedMembers.map((member) => [member.user_id, voiceChannel.id])),
    })

    const { container } = renderActiveCallBar()
    const stage = container.querySelector('.screen-share-stage')

    expect(stage).toHaveAttribute('data-stage-density', 'dense')
    expect(stage).toHaveAttribute('data-stage-columns', '4')
    expect(stage?.querySelectorAll('.voice-stage-tile')).toHaveLength(12)
  })

  it('keeps five remote voices and watched screen audio stable across speaking changes', () => {
    const audioContexts = installAudioContextMock()
    const sharerMic = mediaTrack('audio', 'peer-1-mic')
    const screenAudio = mediaTrack('audio', 'peer-screen-audio')
    markRemoteAudioTrackSource(sharerMic, 'voice')
    markRemoteAudioTrackSource(screenAudio, 'screen')
    const additionalPeerTracks = Array.from({ length: 4 }, (_, index) => {
      const track = mediaTrack('audio', `peer-${index + 2}-mic`)
      markRemoteAudioTrackSource(track, 'voice')
      return track
    })
    const play = vi.mocked(HTMLMediaElement.prototype.play)

    useAppStore.setState({
      members: [
        ...members,
        ...additionalPeerTracks.map((_, index) => ({
          user_id: `peer-${index + 2}`,
          username: `viewer-${index + 2}`,
          avatar_url: null,
          role: 'member',
          status: 'online',
          role_color: null,
        })),
      ],
      voiceStates: {
        [localUser.id]: voiceChannel.id,
        'peer-1': voiceChannel.id,
        ...Object.fromEntries(additionalPeerTracks.map((_, index) => [
          `peer-${index + 2}`,
          voiceChannel.id,
        ])),
      },
    })

    const { container } = renderActiveCallBar({
      remoteStreams: new Map<string, MediaStream>([
        ['peer-1', new MediaStream([sharerMic, screenAudio])],
        ...additionalPeerTracks.map((track, index) => [
          `peer-${index + 2}`,
          new MediaStream([track]),
        ] as [string, MediaStream]),
      ]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
      livekit: {
        roomState: 'connected',
        participants: 6,
        remoteStreams: 5,
      },
    })
    expect(audioContexts).toHaveLength(0)
    const sourceElements = Array.from(container.querySelectorAll<HTMLAudioElement>(
      'audio[data-remote-audio-kind="mic"], audio[data-peer-id="peer-1"][data-remote-audio-kind="screen"]',
    ))
    expect(sourceElements).toHaveLength(6)
    expect(sourceElements.every((element) => element.srcObject instanceof MediaStream && !element.muted)).toBe(true)
    expect(sourceElements.every((element) => play.mock.instances.includes(element))).toBe(true)
    const initialOutputStreams = sourceElements.map((element) => element.srcObject)
    play.mockClear()

    act(() => useAppStore.getState().setVoiceSpeaking(['peer-2', 'peer-3'], false))
    act(() => useAppStore.getState().setVoiceSpeaking(['peer-1', 'peer-2', 'peer-5'], true))
    act(() => useAppStore.getState().setVoiceSpeaking([], false))

    expect(play).not.toHaveBeenCalled()
    expect(sourceElements.map((element) => element.srcObject)).toEqual(initialOutputStreams)
  })

  it('starts newly watched screen audio only once while subscription state settles', async () => {
    installAudioContextMock()
    const screenAudio = mediaTrack('audio', 'peer-screen-audio')
    markRemoteAudioTrackSource(screenAudio, 'screen')
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    let resolvePlayback!: () => void
    play.mockImplementation(() => new Promise<void>((resolve) => {
      resolvePlayback = resolve
    }))
    const remoteStream = new MediaStream([screenAudio])

    const { voice, rerender } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', remoteStream]]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    expect(play).toHaveBeenCalledOnce()
    for (let update = 0; update < 3; update += 1) {
      voice.state = voiceState({
        remoteStreams: new Map([['peer-1', new MediaStream([screenAudio])]]),
        watchedRemoteScreenPeerIds: new Set(['peer-1']),
      })
      rerender(
        <MemoryRouter>
          <ActiveCallBar
            selectedVoiceChannelId={voiceChannel.id}
            activeChannelId={voiceChannel.id}
          />
        </MemoryRouter>
      )
    }

    expect(play).toHaveBeenCalledOnce()
    await act(async () => {
      resolvePlayback()
      await Promise.resolve()
    })

    voice.state = voiceState({
      remoteStreams: new Map([['peer-1', new MediaStream([screenAudio])]]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    rerender(
      <MemoryRouter>
        <ActiveCallBar
          selectedVoiceChannelId={voiceChannel.id}
          activeChannelId={voiceChannel.id}
        />
      </MemoryRouter>
    )

    expect(play).toHaveBeenCalledOnce()
  })

  it('starts screen audio again after the viewer stops and resumes watching', async () => {
    installAudioContextMock()
    const screenAudio = mediaTrack('audio', 'peer-screen-audio')
    markRemoteAudioTrackSource(screenAudio, 'screen')
    const remoteStream = new MediaStream([screenAudio])
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    const { voice, rerender } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', remoteStream]]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(play).toHaveBeenCalledOnce()

    voice.state = voiceState({
      remoteStreams: new Map([['peer-1', remoteStream]]),
      watchedRemoteScreenPeerIds: new Set(),
    })
    rerender(
      <MemoryRouter>
        <ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} />
      </MemoryRouter>
    )
    expect(play).toHaveBeenCalledOnce()

    voice.state = voiceState({
      remoteStreams: new Map([['peer-1', remoteStream]]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })
    rerender(
      <MemoryRouter>
        <ActiveCallBar selectedVoiceChannelId={voiceChannel.id} activeChannelId={voiceChannel.id} />
      </MemoryRouter>
    )

    expect(play).toHaveBeenCalledTimes(2)
  })

  it('uses direct remote playback at normal voice volume without creating Web Audio', () => {
    const audioContexts = installAudioContextMock()
    const remoteMic = mediaTrack('audio', 'peer-mic')
    markRemoteAudioTrackSource(remoteMic, 'voice')
    const play = vi.mocked(HTMLMediaElement.prototype.play)

    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([remoteMic])]]),
    })

    const remoteMicOutput = container.querySelector(
      'audio[data-peer-id="peer-1"][data-remote-audio-kind="mic"]',
    ) as HTMLAudioElement | null
    if (!remoteMicOutput) throw new Error('Remote microphone output was not rendered.')

    expect(audioContexts).toHaveLength(0)
    expect(remoteMicOutput.srcObject).toBeInstanceOf(MediaStream)
    expect((remoteMicOutput.srcObject as MediaStream).getAudioTracks()).toEqual([remoteMic])
    expect(remoteMicOutput.muted).toBe(false)
    expect(play.mock.instances).toContain(remoteMicOutput)
  })

  it('creates an isolated Web Audio gain graph only for voice amplification above 100 percent', () => {
    const audioContexts = installAudioContextMock()
    writeRemotePlaybackVolumes({ 'voice:peer-1': 150 })
    const remoteMic = mediaTrack('audio', 'amplified-peer-mic')
    markRemoteAudioTrackSource(remoteMic, 'voice')

    renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([remoteMic])]]),
    })

    expect(audioContexts).toHaveLength(1)
    expect(audioContexts[0].createMediaStreamSource).toHaveBeenCalledOnce()
    expect(audioContexts[0].createMediaStreamDestination).toHaveBeenCalledOnce()
    const gain = audioContexts[0].createGain.mock.results[0]?.value
    expect(gain?.gain.value).toBe(1.5)
  })

  it('uses direct remote playback in Tauri without creating a Web Audio destination', () => {
    const audioContexts = installAudioContextMock()
    ;(window as Window & { __TAURI_INTERNALS__?: Record<string, unknown> }).__TAURI_INTERNALS__ = {}
    const remoteMic = mediaTrack('audio', 'desktop-peer-mic')
    const remoteScreenAudio = mediaTrack('audio', 'desktop-peer-screen-audio')
    markRemoteAudioTrackSource(remoteMic, 'voice')
    markRemoteAudioTrackSource(remoteScreenAudio, 'screen')
    const play = vi.mocked(HTMLMediaElement.prototype.play)

    const { container } = renderActiveCallBar({
      remoteStreams: new Map([['peer-1', new MediaStream([remoteMic, remoteScreenAudio])]]),
      watchedRemoteScreenPeerIds: new Set(['peer-1']),
    })

    const remoteMicOutput = container.querySelector(
      'audio[data-peer-id="peer-1"][data-remote-audio-kind="mic"]',
    ) as HTMLAudioElement | null
    const remoteScreenOutput = container.querySelector(
      'audio[data-peer-id="peer-1"][data-remote-audio-kind="screen"]',
    ) as HTMLAudioElement | null
    if (!remoteMicOutput || !remoteScreenOutput) throw new Error('Desktop remote audio outputs were not rendered.')

    expect(audioContexts).toHaveLength(0)
    expect(remoteMicOutput.srcObject).toBeInstanceOf(MediaStream)
    expect((remoteMicOutput.srcObject as MediaStream).getAudioTracks()).toEqual([remoteMic])
    expect((remoteScreenOutput.srcObject as MediaStream).getAudioTracks()).toEqual([remoteScreenAudio])
    expect(remoteMicOutput.muted).toBe(false)
    expect(remoteScreenOutput.muted).toBe(false)
    expect(play.mock.instances).toContain(remoteMicOutput)
    expect(play.mock.instances).toContain(remoteScreenOutput)

    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))

    expect(remoteMicOutput.muted).toBe(true)
    expect(remoteScreenOutput.muted).toBe(false)
  })

  it.each([
    ['keeps a voice above 100 percent amplified in Tauri while its sound arrives', 0.1, true],
    ['plays it directly again when the webview gives Web Audio only silence', 0, false],
  ])('%s', async (_name, sample, staysAmplified) => {
    receivedSample = sample
    vi.useFakeTimers()
    try {
      installAudioContextMock()
      ;(window as Window & { __TAURI_INTERNALS__?: Record<string, unknown> }).__TAURI_INTERNALS__ = {}
      writeRemotePlaybackVolumes({ 'voice:peer-1': 200 })
      const remoteMic = mediaTrack('audio', 'loud-peer-mic')
      markRemoteAudioTrackSource(remoteMic, 'voice')
      const { container, voice } = renderActiveCallBar({
        joinedChannelId: 'voice-1',
        remoteStreams: new Map([['peer-1', new MediaStream([remoteMic])]]),
      })
      vi.mocked(voice.isRemoteParticipantSpeaking).mockReturnValue(true)
      const output = container.querySelector('audio[data-remote-audio-kind="mic"]') as HTMLAudioElement
      const playsDirectly = () => (output.srcObject as MediaStream).getAudioTracks()[0] === remoteMic
      expect(playsDirectly()).toBe(false)
      // Chromium gives Web Audio only silence unless an element plays the received voice too.
      const decoder = vi.mocked(HTMLMediaElement.prototype.play).mock.instances.find((element) => (
        element !== output && ((element as HTMLAudioElement).srcObject as MediaStream | null)?.getAudioTracks()[0] === remoteMic
      )) as HTMLAudioElement | undefined
      expect(decoder?.muted).toBe(true)

      await act(() => vi.advanceTimersByTimeAsync(3_000))
      expect(playsDirectly()).toBe(!staysAmplified)
      expect(remoteVoiceVolumeLimit()).toBe(staysAmplified ? 200 : 100)
      // The choice stays saved for the next start.
      expect(readRemotePlaybackVolumes()['voice:peer-1']).toBe(200)
    } finally {
      resetVoiceBoostForTests()
      vi.useRealTimers()
    }
  })

  it('uses the configured shortcut while the web tab is focused', () => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.mute, 'CommandOrControl+Shift+M')
    const localMic = mediaTrack('audio', 'local-mic')
    const { voice } = renderActiveCallBar({
      localStream: new MediaStream([localMic]),
    })

    fireEvent.keyDown(window, { code: 'KeyM', ctrlKey: true, shiftKey: true })

    expect(localMic.enabled).toBe(false)
    expect(voice.setVoiceControls).toHaveBeenCalledWith(true, false, false)
  })

  it('uses F5 as the shortcut although the desktop app already keeps it from reloading', () => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.mute, 'F5')
    const localMic = mediaTrack('audio', 'local-mic')
    renderActiveCallBar({ localStream: new MediaStream([localMic]) })
    const press = new KeyboardEvent('keydown', { key: 'F5', code: 'F5', cancelable: true })
    press.preventDefault()
    act(() => { window.dispatchEvent(press) })
    expect(localMic.enabled).toBe(false)
  })

  it('uses a single key without triggering while typing or conflicting with push-to-talk', () => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.mute, 'F')
    const localMic = mediaTrack('audio', 'local-mic')
    const { voice } = renderActiveCallBar({ localStream: new MediaStream([localMic]) })

    const input = document.createElement('input')
    document.body.append(input)
    fireEvent.keyDown(input, { code: 'KeyF' })
    input.remove()
    expect(localMic.enabled).toBe(true)
    fireEvent.keyDown(window, { code: 'KeyF' })
    expect(localMic.enabled).toBe(false)

    localStorage.setItem('voxpery-settings-voice-mode', 'push_to_talk')
    localStorage.setItem('voxpery-settings-ptt-key', 'F')
    fireEvent.keyDown(window, { code: 'KeyF' })
    expect(localMic.enabled).toBe(false)
    expect(voice.setVoiceControls).toHaveBeenCalledTimes(1)
  })

  it('routes desktop global shortcut events through the existing mute control', () => {
    const localMic = mediaTrack('audio', 'local-mic')
    const { voice } = renderActiveCallBar({
      localStream: new MediaStream([localMic]),
    })

    fireEvent(window, new Event(VOICE_SHORTCUT_EVENTS.mute))

    expect(localMic.enabled).toBe(false)
    expect(voice.setVoiceControls).toHaveBeenCalledWith(true, false, false)
    expect(voice.playVoiceCue).toHaveBeenCalledWith('mute')
  })

  it('turns the sound off and back on from the deafen shortcut, with the microphone as it was', () => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.deafen, 'F8')
    const { voice } = renderActiveCallBar({ localStream: new MediaStream([mediaTrack('audio', 'local-mic')]) })
    fireEvent.keyDown(window, { code: 'F8' })
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, true, false)
    fireEvent.keyDown(window, { code: 'F8' })
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(false, false, false)

    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }))
    fireEvent(window, new Event(VOICE_SHORTCUT_EVENTS.deafen))
    fireEvent(window, new Event(VOICE_SHORTCUT_EVENTS.deafen))
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, false, false)
  })

  it('ignores the deafen shortcut while not in voice', () => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.deafen, 'F8')
    const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
    fireEvent.keyDown(window, { code: 'F8' })
    fireEvent(window, new Event(VOICE_SHORTCUT_EVENTS.deafen))
    expect(voice.setVoiceControls).not.toHaveBeenCalled()
  })

  it('ignores the mute shortcut while not in voice, where nothing would show its effect', () => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.mute, 'F9')
    const { voice } = renderActiveCallBar({ joinedChannelId: null, localStream: null })
    fireEvent(window, new Event(VOICE_SHORTCUT_EVENTS.mute))
    fireEvent.keyDown(window, { code: 'F9' })
    expect(voice.setVoiceControls).not.toHaveBeenCalled()
    expect(voice.playVoiceCue).not.toHaveBeenCalled()
  })

  it.each([
    { shortcut: 'F9', code: 'F9', modifiers: {} },
    { shortcut: 'G', code: 'KeyG', modifiers: {} },
    { shortcut: 'CommandOrControl+Shift+M', code: 'KeyM', modifiers: { ctrlKey: true, shiftKey: true } },
  ])('uses $shortcut while preserving typing, repeat and deafen guards', ({ shortcut, code, modifiers }) => {
    localStorage.setItem(VOICE_SHORTCUT_STORAGE_KEYS.mute, shortcut)
    const { voice } = renderActiveCallBar()
    const input = document.createElement('input')
    document.body.append(input)
    fireEvent.keyDown(input, { code, ...modifiers })
    input.remove()
    fireEvent.keyDown(window, { code, ...modifiers, repeat: true })
    expect(voice.setVoiceControls).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { code, ...modifiers })
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(true, false, false)
    fireEvent.keyDown(window, { code, ...modifiers })
    expect(voice.setVoiceControls).toHaveBeenLastCalledWith(false, false, false)
    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }))
    fireEvent.keyDown(window, { code, ...modifiers })
    expect(voice.setVoiceControls).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('button', { name: 'Unmute microphone' })).toBeDisabled()
    expect(voice.joinVoice).not.toHaveBeenCalled()
    expect(voice.startCamera).not.toHaveBeenCalled()
    expect(voice.startScreenShare).not.toHaveBeenCalled()
  })
})
