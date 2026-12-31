import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectionState, DisconnectReason, Room, RoomEvent, Track, type RemoteParticipant } from 'livekit-client'
import { useAuthStore } from '../stores/auth'
import { useAppStore } from '../stores/app'
import { useSocketStore } from '../stores/socket'
import { useToastStore } from '../stores/toast'
import { useFeatureStore } from '../stores/features'
import type { SystemFeatures } from '../api'
import { remoteScreenPicture, SCREEN_REPUBLISH_GRACE_MS, SCREEN_RETURN_GRACE_MS, useLiveKitVoice } from './useLiveKitVoice'
import { SCREEN_PICTURE_TIMEOUT_MS, SCREEN_RENEWED_PICTURE_TIMEOUT_MS } from './remoteScreenWatchdog'

const mocks = vi.hoisted(() => ({
  cue: vi.fn(),
  stop: vi.fn(),
  audio: { state: 'running' },
  noop: vi.fn(),
  monitor: vi.fn(),
  mic: vi.fn(),
  token: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  turn: vi.fn(),
  rooms: [] as Room[],
}))

vi.mock('../api/webrtc', () => ({
  webrtcApi: { getLivekitToken: mocks.token, getTurnCredentials: mocks.turn },
}))
vi.mock('./hooks/useAudioEngine', async importOriginal => ({
  ...await importOriginal<typeof import('./hooks/useAudioEngine')>(),
  useAudioEngine: () => ({
    getAudioContext: () => mocks.audio,
    playVoiceCue: mocks.cue,
    disconnectAudioContext: mocks.noop,
    buildMicSendTrack: mocks.mic,
    updateMicProcessingSettings: mocks.noop,
    setMicProcessingPaused: () => {},
    destroyRnnoise: mocks.noop,
  }),
}))
vi.mock('./hooks/useLocalMedia', () => ({
  useLocalMedia: () => ({
    applyLocalMicSettings: mocks.noop,
    getInputVolumeFactor: () => 1,
    getScreenShareEncoding: mocks.noop,
    cleanupLocalMedia: mocks.noop,
  }),
}))
vi.mock('./hooks/useVoiceActivity', () => ({
  useVoiceActivity: () => ({ voiceMode: 'voice_activity', startLocalSpeakingMonitor: mocks.monitor, stopLocalSpeakingMonitor: mocks.noop }),
}))
vi.mock('./hooks/useWebrtcDiagnostics', () => ({ useWebrtcDiagnostics: () => ({}) }))
vi.mock('./hooks/useVoiceForegroundRecovery', () => ({ useVoiceForegroundRecovery: () => mocks.noop }))
vi.mock('livekit-client', async importOriginal => {
  const sdk = await importOriginal<typeof import('livekit-client')>()
  return {
    ...sdk,
    isBrowserSupported: () => true,
    Room: class extends sdk.Room {
      constructor(...args: ConstructorParameters<typeof sdk.Room>) {
        super(...args)
        mocks.rooms.push(this)
        this.connect = mocks.connect
        this.disconnect = mocks.disconnect
      }
    },
  }
})

let room: Room
function peer(identity: string): RemoteParticipant {
  return { identity, trackPublications: new Map(), setDisconnected: vi.fn() } as unknown as RemoteParticipant
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.rooms.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  useAuthStore.setState({
    user: { id: 'cue-local', username: 'cue-local', email: 'cue@example.test', status: 'online', email_verified: true },
    token: 'test-token',
  })
  useAppStore.setState({ voiceStates: {}, voiceControls: {}, joinedVoiceChannelId: null })
  useSocketStore.setState({ isConnected: true })
  mocks.token.mockResolvedValue({ ws_url: 'ws://example.test', token: 'test-token' })
  mocks.mic.mockImplementation(async (stream: MediaStream) => ({
    track: stream.getAudioTracks()[0], vadStream: stream, source: 'raw', cancelGate: mocks.noop,
  }))
  mocks.connect.mockImplementation(async () => {
    room = mocks.rooms.at(-1)!
    room.state = ConnectionState.Connected
    const existing = peer('existing-peer')
    room.remoteParticipants.set(existing.identity, existing)
    room.emit(RoomEvent.ParticipantConnected, existing)
    vi.spyOn(room.localParticipant, 'publishTrack').mockResolvedValue({
      track: { stop: mocks.stop, mute: mocks.noop, unmute: mocks.noop },
    } as never)
  })
  mocks.disconnect.mockImplementation(async function (this: Room) {
    this.state = ConnectionState.Disconnected
    this.removeAllListeners()
  })
})

afterEach(() => {
  vi.useRealTimers()
  room?.removeAllListeners()
  cleanup()
  useSocketStore.getState().disconnect()
  useAuthStore.setState({ user: null, token: null })
  useAppStore.setState({ joinedVoiceChannelId: null, voiceStates: {}, voiceControls: {} })
  vi.restoreAllMocks()
})

async function join() {
  const hook = renderHook(() => useLiveKitVoice())
  const track = { kind: 'audio', enabled: true, stop: mocks.stop } as unknown as MediaStreamTrack
  await act(async () => { await hook.result.current.joinVoice('cue-channel', { preflightStream: new MediaStream([track]) }) })
  return hook
}

describe('LiveKit participant cue lifecycle', () => {
  it('hydrates existing participants silently, with only the local join confirmation', async () => {
    await join()
    expect(mocks.cue.mock.calls).toEqual([['join']])
  })

  it('keeps the actual SDK full-restart teardown and restored snapshot silent', async () => {
    await join()
    mocks.cue.mockClear()
    await act(async () => {
      // LiveKit removes participants BEFORE emitting Reconnecting. Exercise that
      // exact installed SDK ordering, not a friendlier mocked event sequence.
      const sdk = room as unknown as { handleRestarting: () => void }
      sdk.handleRestarting()
    })
    expect(room.state).toBe(ConnectionState.Reconnecting)
    expect(mocks.cue).not.toHaveBeenCalled()
    await act(async () => {
      const restored = peer('existing-peer')
      room.remoteParticipants.set(restored.identity, restored)
      room.state = ConnectionState.Connected
      room.emit(RoomEvent.Reconnected)
      room.emit(RoomEvent.ParticipantConnected, restored)
    })
    expect(mocks.cue).not.toHaveBeenCalled()
  })

  it('plays real membership transitions once, including a genuine leave and rejoin', async () => {
    await join()
    mocks.cue.mockClear()
    const newcomer = peer('new-peer')
    await act(async () => {
      room.remoteParticipants.set(newcomer.identity, newcomer)
      room.emit(RoomEvent.ParticipantConnected, newcomer)
      room.emit(RoomEvent.ParticipantConnected, newcomer)
    })
    expect(mocks.cue.mock.calls).toEqual([['join']])
    await act(async () => {
      room.remoteParticipants.delete(newcomer.identity)
      room.emit(RoomEvent.ParticipantDisconnected, newcomer, DisconnectReason.CLIENT_INITIATED)
      room.emit(RoomEvent.ParticipantDisconnected, newcomer, DisconnectReason.CLIENT_INITIATED)
    })
    expect(mocks.cue.mock.calls).toEqual([['join'], ['leave']])
    await act(async () => {
      room.remoteParticipants.set(newcomer.identity, newcomer)
      room.emit(RoomEvent.ParticipantConnected, newcomer)
    })
    expect(mocks.cue.mock.calls).toEqual([['join'], ['leave'], ['join']])
  })

  it('plays the leave cue as soon as the server reports a departure, and only once', async () => {
    await join()
    mocks.cue.mockClear()
    const existing = room.remoteParticipants.get('existing-peer')!
    expect(useAppStore.getState().voiceStates['existing-peer']).toBe('cue-channel')
    // A closed tab: the server learns first, LiveKit only after its own timeout.
    act(() => useAppStore.getState().setVoiceState('existing-peer', null))
    expect(mocks.cue.mock.calls).toEqual([['leave']])
    await act(async () => {
      room.remoteParticipants.delete(existing.identity)
      room.emit(RoomEvent.ParticipantDisconnected, existing, DisconnectReason.SIGNAL_CLOSE)
    })
    vi.useFakeTimers()
    act(() => vi.advanceTimersByTime(5000))
    expect(mocks.cue.mock.calls).toEqual([['leave']])
  })

  it('replays the join cue when the server reports a return LiveKit never dropped', async () => {
    await join()
    mocks.cue.mockClear()
    act(() => useAppStore.getState().setVoiceState('existing-peer', null))
    act(() => useAppStore.getState().setVoiceState('existing-peer', 'cue-channel'))
    expect(mocks.cue.mock.calls).toEqual([['leave'], ['join']])
  })

  it('does not announce a remote participant who returns after a brief signal loss', async () => {
    await join()
    mocks.cue.mockClear()
    vi.useFakeTimers()
    const existing = room.remoteParticipants.get('existing-peer')!
    await act(async () => {
      room.remoteParticipants.delete(existing.identity)
      room.emit(RoomEvent.ParticipantDisconnected, existing, DisconnectReason.SIGNAL_CLOSE)
    })
    expect(mocks.cue).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(1500)
      const restored = peer(existing.identity)
      room.remoteParticipants.set(restored.identity, restored)
      room.emit(RoomEvent.ParticipantConnected, restored)
    })
    act(() => vi.advanceTimersByTime(3000))
    expect(mocks.cue).not.toHaveBeenCalled()
  })

  it('announces a remote participant who does not return after the reconnect grace', async () => {
    await join()
    mocks.cue.mockClear()
    vi.useFakeTimers()
    const existing = room.remoteParticipants.get('existing-peer')!
    await act(async () => {
      room.remoteParticipants.delete(existing.identity)
      room.emit(RoomEvent.ParticipantDisconnected, existing, DisconnectReason.SIGNAL_CLOSE)
    })
    expect(mocks.cue).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(2999))
    expect(mocks.cue).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(mocks.cue.mock.calls).toEqual([['leave']])
    await act(async () => {
      const restored = peer(existing.identity)
      room.remoteParticipants.set(restored.identity, restored)
      room.emit(RoomEvent.ParticipantConnected, restored)
    })
    expect(mocks.cue.mock.calls).toEqual([['leave'], ['join']])
  })

  it('does not play a queued remote cue after leaving the room', async () => {
    const hook = await join()
    mocks.cue.mockClear()
    await act(async () => {
      const newcomer = peer('new-peer')
      room.remoteParticipants.set(newcomer.identity, newcomer)
      room.emit(RoomEvent.ParticipantConnected, newcomer)
      hook.result.current.leaveVoice({ skipLeaveSound: true })
    })
    expect(mocks.cue).not.toHaveBeenCalled()
  })

  it('keeps signaling resync and buffered duplicate membership silent', async () => {
    await join()
    mocks.cue.mockClear()
    await act(async () => {
      room.state = ConnectionState.SignalReconnecting
      room.emit(RoomEvent.SignalReconnecting)
      room.remoteParticipants.set('snapshot-peer', peer('snapshot-peer'))
      room.state = ConnectionState.Connected
      room.emit(RoomEvent.Reconnected)
      for (const participant of room.remoteParticipants.values()) room.emit(RoomEvent.ParticipantConnected, participant)
    })
    expect(mocks.cue).not.toHaveBeenCalled()
    await act(async () => {
      const departed = room.remoteParticipants.get('snapshot-peer')!
      room.remoteParticipants.delete(departed.identity)
      room.emit(RoomEvent.ParticipantDisconnected, departed, DisconnectReason.CLIENT_INITIATED)
    })
    expect(mocks.cue.mock.calls).toEqual([['leave']])
  })

  it('cancels a pending remote leave cue when the local room reconnects', async () => {
    await join()
    mocks.cue.mockClear()
    vi.useFakeTimers()
    const existing = room.remoteParticipants.get('existing-peer')!
    await act(async () => {
      room.remoteParticipants.delete(existing.identity)
      room.emit(RoomEvent.ParticipantDisconnected, existing, DisconnectReason.SIGNAL_CLOSE)
      room.state = ConnectionState.Reconnecting
      room.emit(RoomEvent.Reconnecting)
    })
    act(() => vi.advanceTimersByTime(3000))
    expect(mocks.cue).not.toHaveBeenCalled()
    await act(async () => {
      const restored = peer(existing.identity)
      room.remoteParticipants.set(restored.identity, restored)
      room.state = ConnectionState.Connected
      room.emit(RoomEvent.Reconnected)
      room.emit(RoomEvent.ParticipantConnected, restored)
    })
    expect(mocks.cue).not.toHaveBeenCalled()
  })

  it('cancels a pending remote leave cue when this user leaves the room', async () => {
    const hook = await join()
    mocks.cue.mockClear()
    vi.useFakeTimers()
    const existing = room.remoteParticipants.get('existing-peer')!
    await act(async () => {
      room.remoteParticipants.delete(existing.identity)
      room.emit(RoomEvent.ParticipantDisconnected, existing, DisconnectReason.SIGNAL_CLOSE)
      hook.result.current.leaveVoice({ skipLeaveSound: true })
    })
    act(() => vi.advanceTimersByTime(3000))
    expect(mocks.cue).not.toHaveBeenCalled()
  })

  it('ignores unknown departures and pending events from a disconnected room', async () => {
    await join()
    mocks.cue.mockClear()
    await act(async () => { room.emit(RoomEvent.ParticipantDisconnected, peer('unknown-peer')) })
    expect(mocks.cue).not.toHaveBeenCalled()
    await act(async () => {
      room.emit(RoomEvent.ParticipantDisconnected, room.remoteParticipants.get('existing-peer')!)
      room.state = ConnectionState.Disconnected
      room.emit(RoomEvent.Disconnected, DisconnectReason.CLIENT_INITIATED)
    })
    expect(mocks.cue).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('says so when a call ends because the connection stayed away, and offers to join again', async () => {
    await join()
    mocks.cue.mockClear()
    await act(async () => {
      room.state = ConnectionState.Disconnected
      room.emit(RoomEvent.Disconnected, DisconnectReason.UNKNOWN_REASON)
    })
    expect(mocks.cue.mock.calls.map(([cue]) => cue)).toEqual(['leave'])
    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ title: 'Your voice call ended', action: expect.objectContaining({ label: 'Join again' }) }),
    ])
    useToastStore.setState({ toasts: [] })
  })
})

describe('a departure reported by the server', () => {
  const depart = () => act(async () => { useAppStore.setState({ joinedVoiceChannelId: null }) })
  const receive = (type: string) => act(async () => {
    useSocketStore.getState().listeners.forEach((listener) => listener({ type, data: { channel_id: 'cue-channel' } } as never))
  })
  const titles = () => useToastStore.getState().toasts.map((toast) => toast.title)
  const joinCall = async () => {
    await join()
    await act(async () => { useAppStore.setState({ joinedVoiceChannelId: 'cue-channel' }) })
    mocks.cue.mockClear()
    useToastStore.setState({ toasts: [] })
  }
  afterEach(() => useToastStore.setState({ toasts: [] }))

  const send = vi.fn()
  const realSend = useSocketStore.getState().send
  afterEach(() => act(() => useSocketStore.setState({ send: realSend, silenceEndedAt: -Infinity })))
  const sent = (type: string) => send.mock.calls.filter(([name]) => name === type)
  const joinedChannel = () => useAppStore.getState().joinedVoiceChannelId
  const reconnected = () => act(async () => {
    room.state = ConnectionState.Connected
    room.emit(RoomEvent.Reconnected)
  })
  const serverSays = (channelId: string | null) => act(async () => {
    useAppStore.setState((state) => ({ voiceStates: { ...state.voiceStates, 'cue-local': channelId } }))
  })
  const joinWatched = async () => {
    useSocketStore.setState({ send })
    await joinCall()
    await serverSays(null)
    send.mockClear()
  }

  it('waits while LiveKit reconnects, then takes the call back', async () => {
    await joinWatched()
    vi.useFakeTimers()
    room.state = ConnectionState.Reconnecting
    await depart()
    expect(joinedChannel()).toBe('cue-channel')
    expect(sent('LeaveVoice')).toEqual([])
    expect(sent('JoinVoice')).toEqual([])

    await reconnected()
    expect(sent('JoinVoice')).toHaveLength(1)
    expect(sent('SetVoiceControl')).toHaveLength(1)
    await serverSays('cue-channel')
    act(() => vi.advanceTimersByTime(60_000))
    expect(joinedChannel()).toBe('cue-channel')
    expect(titles()).toEqual([])
    expect(mocks.cue).not.toHaveBeenCalled()
  })

  it('offers to join again when LiveKit cannot reconnect', async () => {
    await joinWatched()
    room.state = ConnectionState.Reconnecting
    await depart()
    await act(async () => {
      room.state = ConnectionState.Disconnected
      room.emit(RoomEvent.Disconnected, DisconnectReason.UNKNOWN_REASON)
    })
    expect(joinedChannel()).toBeNull()
    expect(titles()).toEqual(['Your voice call ended'])
    expect(mocks.cue.mock.calls).toEqual([['leave']])
  })

  it('takes the call back when the departure comes after LiveKit, but only once', async () => {
    await joinWatched()
    vi.useFakeTimers()
    await reconnected()
    act(() => vi.advanceTimersByTime(1000))
    await depart()
    expect(joinedChannel()).toBe('cue-channel')
    expect(sent('JoinVoice')).toHaveLength(1)

    act(() => vi.advanceTimersByTime(1000))
    await depart()
    expect(joinedChannel()).toBeNull()
    expect(titles()).toEqual(['Your voice call ended'])
  })

  it('takes the call back when only the messages of the server had stopped', async () => {
    await joinWatched()
    act(() => useSocketStore.setState({ silenceEndedAt: Date.now() }))
    await depart()
    expect(sent('JoinVoice')).toHaveLength(1)
    expect(joinedChannel()).toBe('cue-channel')
  })

  it('gives up when the server does not list the user again', async () => {
    await joinWatched()
    vi.useFakeTimers()
    room.state = ConnectionState.Reconnecting
    await depart()
    await reconnected()
    act(() => vi.advanceTimersByTime(9_000))
    expect(joinedChannel()).toBe('cue-channel')
    act(() => vi.advanceTimersByTime(2_000))
    expect(joinedChannel()).toBeNull()
    expect(titles()).toEqual(['Your voice call ended'])
  })

  it('reports a new LiveKit participant at once', async () => {
    await joinWatched()
    await reconnected()
    expect(sent('JoinVoice')).toEqual([])
    vi.spyOn(room.localParticipant, 'sid', 'get').mockReturnValue('PA_new')
    await reconnected()
    expect(sent('JoinVoice')).toEqual([['JoinVoice', { channel_id: 'cue-channel', participant_sid: 'PA_new' }]])
  })

  it('says so when LiveKit turns away someone who was removed during the outage', async () => {
    const removed = () => act(async () => { room.emit(RoomEvent.Disconnected, DisconnectReason.PARTICIPANT_REMOVED) })
    await joinCall()
    await removed()
    expect(titles()).toEqual([])

    await joinCall()
    await act(async () => { room.emit(RoomEvent.Reconnecting) })
    await removed()
    expect(titles()).toEqual(['Removed from voice'])
  })

  it('stays silent in a working call and when a moderator ended it', async () => {
    await joinCall()
    room.state = ConnectionState.Connected
    await depart()
    expect(titles()).toEqual([])

    await joinCall()
    room.state = ConnectionState.Reconnecting
    await receive('VoiceMemberDisconnected')
    await depart()
    expect(titles()).toEqual([])
  })
})

describe('LiveKit ICE configuration', () => {
  afterEach(() => useFeatureStore.setState({ features: null }))

  it('leaves ICE servers to LiveKit and asks for no TURN credentials when none are configured', async () => {
    useFeatureStore.setState({ features: { turn_enabled: false } as SystemFeatures })
    await join()
    expect(mocks.turn).not.toHaveBeenCalled()
    expect(mocks.connect.mock.calls[0][2].rtcConfig).toBeUndefined()
  })

  it('uses only this server\'s TURN when it is configured', async () => {
    useFeatureStore.setState({ features: { turn_enabled: true } as SystemFeatures })
    mocks.turn.mockResolvedValue({ urls: ['turn:turn.example.test:3478'], username: 'u', credential: 'c' })
    await join()
    expect(mocks.connect.mock.calls[0][2].rtcConfig).toEqual({
      iceServers: [{ urls: ['turn:turn.example.test:3478'], username: 'u', credential: 'c' }],
    })
  })
})

describe('watched screen shares', () => {
  function screenPublication(trackSid: string) {
    const publication = {
      trackSid,
      kind: 'video',
      source: Track.Source.ScreenShare,
      isDesired: true, // autoSubscribe
      isSubscribed: false,
      isEnabled: true,
      isMuted: false,
      track: undefined as unknown,
      setSubscribed: vi.fn((value: boolean) => { publication.isDesired = value }),
    }
    return publication
  }
  async function publish(publication: ReturnType<typeof screenPublication>) {
    const publisher = room.remoteParticipants.get('existing-peer')!
    await act(async () => {
      publisher.trackPublications.set(publication.trackSid, publication as never)
      room.emit(RoomEvent.TrackPublished, publication as never, publisher)
    })
  }
  async function unpublish(publication: ReturnType<typeof screenPublication>) {
    const publisher = room.remoteParticipants.get('existing-peer')!
    await act(async () => {
      publisher.trackPublications.delete(publication.trackSid)
      room.emit(RoomEvent.TrackUnpublished, publication as never, publisher)
    })
  }

  it('cancels the pending subscription of a share nobody chose to watch', async () => {
    await join()
    const share = screenPublication('TR_1')
    await publish(share)
    expect(share.setSubscribed.mock.calls).toEqual([[false]])
  })

  it('renews a stream without a picture once, then reports it, and tries again on request', async () => {
    const { result } = await join()
    const share = screenPublication('TR_1')
    await publish(share)
    vi.useFakeTimers()
    act(() => result.current.setRemoteMediaSubscribed('existing-peer', 'screen', true))
    share.setSubscribed.mockClear()

    act(() => vi.advanceTimersByTime(SCREEN_PICTURE_TIMEOUT_MS))
    expect(share.setSubscribed.mock.calls).toEqual([[false]])
    expect(result.current.state.stalledRemoteScreenPeerIds.size).toBe(0)
    act(() => vi.advanceTimersByTime(SCREEN_RENEWED_PICTURE_TIMEOUT_MS))
    expect(share.setSubscribed.mock.calls).toEqual([[false], [true]])
    expect([...result.current.state.stalledRemoteScreenPeerIds]).toEqual(['existing-peer'])

    act(() => result.current.retryRemoteScreenShare('existing-peer'))
    expect(result.current.state.stalledRemoteScreenPeerIds.size).toBe(0)
    act(() => vi.advanceTimersByTime(1000))
    expect(share.isDesired).toBe(true)
    expect(share.setSubscribed).toHaveBeenCalledTimes(4)
  })

  it('goes on watching a share that is published again right away, and only then', async () => {
    const { result } = await join()
    const first = screenPublication('TR_1')
    await publish(first)
    vi.useFakeTimers()
    act(() => result.current.setRemoteMediaSubscribed('existing-peer', 'screen', true))

    await unpublish(first)
    act(() => vi.advanceTimersByTime(SCREEN_REPUBLISH_GRACE_MS - 1000))
    const second = screenPublication('TR_2')
    await publish(second)
    act(() => vi.advanceTimersByTime(2000))
    expect(second.isDesired).toBe(true)
    expect(result.current.state.watchedRemoteScreenPeerIds.has('existing-peer')).toBe(true)

    await unpublish(second)
    act(() => vi.advanceTimersByTime(SCREEN_REPUBLISH_GRACE_MS))
    expect(result.current.state.watchedRemoteScreenPeerIds.size).toBe(0)
    const later = screenPublication('TR_3')
    await publish(later)
    expect(later.isDesired).toBe(false)
  })

  const publisherLeaves = (reason?: DisconnectReason) => act(async () => {
    const publisher = room.remoteParticipants.get('existing-peer')!
    room.remoteParticipants.delete('existing-peer')
    room.emit(RoomEvent.ParticipantDisconnected, publisher, reason)
  })
  const publisherReturns = () => act(async () => {
    const publisher = peer('existing-peer')
    room.remoteParticipants.set('existing-peer', publisher)
    room.emit(RoomEvent.ParticipantConnected, publisher)
  })
  async function watch() {
    const hook = await join()
    await publish(screenPublication('TR_1'))
    vi.useFakeTimers()
    act(() => hook.result.current.setRemoteMediaSubscribed('existing-peer', 'screen', true))
    return () => hook.result.current.state.watchedRemoteScreenPeerIds.has('existing-peer')
  }

  it('goes on after the network of the person sharing was away', async () => {
    const watched = await watch()
    await publisherLeaves()
    act(() => vi.advanceTimersByTime(SCREEN_RETURN_GRACE_MS - 1000))
    await publisherReturns()
    const again = screenPublication('TR_2')
    await publish(again)
    act(() => vi.advanceTimersByTime(SCREEN_RETURN_GRACE_MS))
    expect(again.isDesired).toBe(true)
    expect(watched()).toBe(true)
  })

  it('goes on after an outage of this user, however long it was', async () => {
    const watched = await watch()
    await publisherLeaves()
    room.state = ConnectionState.Reconnecting
    act(() => vi.advanceTimersByTime(SCREEN_RETURN_GRACE_MS * 2.5))
    expect(watched()).toBe(true)
    room.state = ConnectionState.Connected
    await publisherReturns()
    const again = screenPublication('TR_2')
    await publish(again)
    act(() => vi.advanceTimersByTime(SCREEN_RETURN_GRACE_MS))
    expect(again.isDesired).toBe(true)
    expect(watched()).toBe(true)
  })

  it('ends when the person sharing leaves, or does not come back', async () => {
    for (const reason of [DisconnectReason.CLIENT_INITIATED, DisconnectReason.PARTICIPANT_REMOVED]) {
      const watched = await watch()
      await publisherLeaves(reason)
      expect(watched()).toBe(false)
      vi.useRealTimers()
      cleanup()
    }
    const watched = await watch()
    await publisherLeaves()
    act(() => vi.advanceTimersByTime(SCREEN_RETURN_GRACE_MS))
    expect(watched()).toBe(false)
  })

  it('tells the server again who watches when the person sharing dropped out of voice', async () => {
    const send = vi.fn()
    const realSend = useSocketStore.getState().send
    useSocketStore.setState({ send })
    await watch()
    const receive = (type: string, data: object) => act(async () => {
      useSocketStore.getState().listeners.forEach((listener) => listener({ type, data } as never))
    })
    const watching = ['SetScreenShareWatching', { publisher_user_id: 'existing-peer', watching: true }]
    send.mockClear()
    await receive('VoiceControlUpdate', { user_id: 'existing-peer', screen_sharing: true })
    expect(send.mock.calls).not.toContainEqual(watching)
    await receive('VoiceStateUpdate', { user_id: 'existing-peer', channel_id: null })
    await receive('VoiceControlUpdate', { user_id: 'existing-peer', screen_sharing: true })
    expect(send.mock.calls.filter(([type]) => type === 'SetScreenShareWatching')).toEqual([watching])
    act(() => useSocketStore.setState({ send: realSend }))
  })

  it('tells a picture that is late from one that is not asked for', () => {
    const track = (muted: boolean) => ({ mediaStreamTrack: { muted } }) as never
    expect(remoteScreenPicture({ track: undefined, isEnabled: true }, true)).toBe('waiting')
    expect(remoteScreenPicture({ track: track(true), isEnabled: true }, true)).toBe('waiting')
    expect(remoteScreenPicture({ track: track(true), isEnabled: false }, true)).toBe('paused')
    expect(remoteScreenPicture({ track: track(false), isEnabled: true }, true)).toBe('playing')
    expect(remoteScreenPicture({ track: undefined, isEnabled: true }, false)).toBe('paused')
    expect(remoteScreenPicture(undefined, true)).toBe('paused')
  })
})

describe('the microphone after LiveKit published it again', () => {
  // The order of the SDK after a longer outage (LocalParticipant.republishAllTracks): out of the
  // room, `LocalTrackUnpublished`, then the same track back in and `LocalTrackPublished`.
  async function outage(during?: (voice: ReturnType<typeof useLiveKitVoice>) => void) {
    const raw = { kind: 'audio', enabled: true, readyState: 'live', stop: mocks.stop } as unknown as MediaStreamTrack
    mocks.mic.mockImplementation(async (stream: MediaStream, _volume, _muted, rawRef: { current: unknown }) => {
      rawRef.current = raw
      return { track: raw, vadStream: stream, source: 'raw', cancelGate: mocks.noop }
    })
    const hook = renderHook(() => useLiveKitVoice())
    await act(async () => { await hook.result.current.joinVoice('cue-channel', { preflightStream: new MediaStream([raw]) }) })
    const track = { kind: 'audio', mediaStreamTrack: raw, stop: mocks.stop, mute: vi.fn(), unmute: vi.fn() }
    let current: unknown
    vi.spyOn(room.localParticipant, 'getTrackPublication').mockImplementation(
      (source) => (source === Track.Source.Microphone ? current : undefined) as never)
    const publication = { source: Track.Source.Microphone, track }
    mocks.monitor.mockClear()
    await act(async () => {
      room.state = ConnectionState.Reconnecting
      room.emit(RoomEvent.LocalTrackUnpublished, publication as never, room.localParticipant)
    })
    expect(raw.enabled).toBe(false)
    act(() => during?.(hook.result.current))
    vi.mocked(room.localParticipant.publishTrack).mockClear()
    await act(async () => {
      current = { ...publication }
      room.emit(RoomEvent.LocalTrackPublished, current as never, room.localParticipant)
      room.state = ConnectionState.Connected
      room.emit(RoomEvent.Reconnected)
    })
    expect(room.localParticipant.publishTrack).not.toHaveBeenCalled()
    return { hook, raw, track }
  }

  it('is heard again, and the speaking light works', async () => {
    const { hook, raw, track } = await outage()
    expect(raw.enabled).toBe(true)
    expect(track.unmute).toHaveBeenCalled()
    expect(mocks.monitor).toHaveBeenCalled()
    expect(hook.result.current.state.localStream).not.toBeNull()
  })

  it('stays silent for someone a moderator muted meanwhile', async () => {
    const { raw, track } = await outage(() => {
      useAppStore.setState({ voiceControls: { 'cue-local': { muted: false, deafened: false, screenSharing: false, serverMuted: true } } as never })
    })
    expect(raw.enabled).toBe(false)
    expect(track.unmute).not.toHaveBeenCalled()
  })

  it('stays silent for someone who muted themselves', async () => {
    const { raw, track } = await outage((voice) => { void voice.setVoiceControls(true, false, false) })
    expect(raw.enabled).toBe(false)
    expect(track.unmute).not.toHaveBeenCalled()
  })
})

describe('microphones while deafened', () => {
  function microphone(trackSid: string) {
    const publication = {
      trackSid,
      kind: 'audio',
      source: Track.Source.Microphone,
      isDesired: true,
      isSubscribed: false,
      isEnabled: true,
      isMuted: false,
      track: undefined as unknown,
      setSubscribed: vi.fn(),
      setEnabled: vi.fn((value: boolean) => { publication.isEnabled = value }),
    }
    return publication
  }

  it('are not downloaded, also from people who join later, and come back with the sound', async () => {
    const { result } = await join()
    const publish = async (publication: ReturnType<typeof microphone>) => {
      const publisher = room.remoteParticipants.get('existing-peer')!
      await act(async () => {
        publisher.trackPublications.set(publication.trackSid, publication as never)
        room.emit(RoomEvent.TrackPublished, publication as never, publisher)
      })
    }
    const early = microphone('TR_early')
    await publish(early)
    expect(early.setEnabled).not.toHaveBeenCalled()

    act(() => result.current.setRemoteMicrophonePlaybackMuted(true))
    expect(early.setEnabled.mock.calls).toEqual([[false]])
    const late = microphone('TR_late')
    await publish(late)
    expect(late.setEnabled.mock.calls).toEqual([[false]])

    act(() => result.current.setRemoteMicrophonePlaybackMuted(false))
    expect(early.isEnabled && late.isEnabled).toBe(true)
    expect(late.setSubscribed).not.toHaveBeenCalled()
  })
})
