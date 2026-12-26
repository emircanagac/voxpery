import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyScreenShareSenderEncoding,
  screenShareSmallLayer,
  cloneLiveMicrophoneStream,
  clearRemoteMediaStartCue,
  createRemoteTrackMuteChangeHandler,
  getCameraPublishOptions,
  getLiveKitParticipantCount,
  getMicrophonePublishOptions,
  nextCameraFacingMode,
  getPreferredCameraCodec,
  getPreferredScreenShareCodec,
  getScreenShareAudioPublishOptions,
  getScreenSharePublishOptions,
  isRetryableVoiceJoinError,
  LIVEKIT_AUTO_SUBSCRIBE,
  reconcileLiveKitVoicePresence,
  reconcileFinalMediaDisconnect,
  remoteMediaKindForSource,
  remoteMediaStartCueKey,
  remoteMediaVoiceCue,
  resyncVoiceStateAfterReconnect,
  shouldSubscribeRemotePublication,
  shouldSubscribeRemoteTrack,
  shouldPlayRemoteMediaStartCue,
  shouldPlayRemoteMediaStopCue,
  shouldRecoverMicrophoneTrack,
  voiceJoinModeration,
} from './useLiveKitVoice'
import { AudioPresets, BackupCodecPolicy, ConnectionError, Track, type Participant, type RemoteParticipant, type TrackPublication } from 'livekit-client'
import { isScreenShareAudioTrack } from './remoteMediaControls'
import { useAppStore } from '../stores/app'

describe('microphone publish options', () => {
  it('uses a high-quality mono Opus profile with resilience enabled', () => {
    expect(getMicrophonePublishOptions()).toMatchObject({
      source: Track.Source.Microphone,
      audioPreset: AudioPresets.musicHighQuality,
      dtx: true,
      red: true,
      forceStereo: false,
    })
  })

  it('uses a resilient mono Opus profile on mobile runtimes', () => {
    expect(getMicrophonePublishOptions(true)).toMatchObject({
      source: Track.Source.Microphone,
      audioPreset: AudioPresets.music,
      dtx: true,
      red: true,
      forceStereo: false,
    })
  })
})

describe('server voice moderation on join', () => {
  it('blocks microphone publication after reconnect while keeping self mute separate', () => {
    expect(voiceJoinModeration(false, false, true, false)).toEqual({
      canPublishMicrophone: false,
      muted: true,
      deafened: false,
    })
    expect(voiceJoinModeration(false, false, false, true)).toEqual({
      canPublishMicrophone: false,
      muted: true,
      deafened: true,
    })
    expect(voiceJoinModeration(true, false, false, false)).toEqual({
      canPublishMicrophone: true,
      muted: true,
      deafened: false,
    })
  })
})

describe('voice room switching microphone capture', () => {
  it('clones an active microphone track without requesting a new capture', () => {
    const clonedTrack = { kind: 'audio', readyState: 'live' } as MediaStreamTrack
    const sourceTrack = {
      kind: 'audio',
      readyState: 'live',
      clone: vi.fn(() => clonedTrack),
    } as unknown as MediaStreamTrack

    const stream = cloneLiveMicrophoneStream(sourceTrack)

    expect(sourceTrack.clone).toHaveBeenCalledOnce()
    expect(stream?.getAudioTracks()).toEqual([clonedTrack])
  })

  it('does not reuse an ended microphone track', () => {
    const sourceTrack = {
      readyState: 'ended',
      clone: vi.fn(),
    } as unknown as MediaStreamTrack

    expect(cloneLiveMicrophoneStream(sourceTrack)).toBeUndefined()
    expect(sourceTrack.clone).not.toHaveBeenCalled()
  })
})

describe('initial remote subscription policy', () => {
  it('hydrates existing microphone publications during room join', () => {
    expect(LIVEKIT_AUTO_SUBSCRIBE).toBe(true)
  })
})

describe('mobile camera selection', () => {
  it('alternates between front and rear camera modes', () => {
    expect(nextCameraFacingMode('user')).toBe('environment')
    expect(nextCameraFacingMode('environment')).toBe('user')
  })
})

describe('screen-share audio publish options', () => {
  it('preserves continuous system audio as high-quality stereo', () => {
    expect(getScreenShareAudioPublishOptions()).toMatchObject({
      source: Track.Source.ScreenShareAudio,
      audioPreset: AudioPresets.musicHighQualityStereo,
      dtx: false,
      red: true,
      forceStereo: true,
    })
  })
})

describe('media reliability', () => {
  it('moves a running two-layer share to a new quality without touching which layers run', () => {
    const running: RTCRtpEncodingParameters[] = [
      { rid: 'q', active: false, scaleResolutionDownBy: 1.5, maxBitrate: 1_500_000, maxFramerate: 30 },
      { rid: 'f', active: true, scaleResolutionDownBy: 1, maxBitrate: 8_000_000, maxFramerate: 60 },
    ]

    expect(applyScreenShareSenderEncoding(running, { maxBitrate: 5_000_000, maxFramerate: 60 }, { width: 1280, height: 720 })).toEqual([
      { rid: 'q', active: false, scaleResolutionDownBy: 1, maxBitrate: 1_500_000, maxFramerate: 30 },
      { rid: 'f', active: true, scaleResolutionDownBy: 1, maxBitrate: 5_000_000, maxFramerate: 60 },
    ])
    // A portrait window fits 720x1280, an ultrawide one 1280 across.
    expect(applyScreenShareSenderEncoding(running, { maxBitrate: 6_000_000, maxFramerate: 30 }, { width: 1080, height: 1920 })).toEqual([
      { rid: 'q', active: false, scaleResolutionDownBy: 1.5, maxBitrate: 1_500_000, maxFramerate: 30 },
      { rid: 'f', active: true, scaleResolutionDownBy: 1, maxBitrate: 6_000_000, maxFramerate: 30 },
    ])
    expect(applyScreenShareSenderEncoding(running, { maxBitrate: 6_000_000, maxFramerate: 30 }, { width: 1920, height: 800 })[0].scaleResolutionDownBy).toBe(1.5)
    // A single stream (Safari) only gets the new caps.
    expect(applyScreenShareSenderEncoding([{ maxBitrate: 8_000_000, maxFramerate: 60 }], { maxBitrate: 6_000_000, maxFramerate: 30 }, { width: 1920, height: 1080 }))
      .toEqual([{ maxBitrate: 6_000_000, maxFramerate: 30 }])
    expect(applyScreenShareSenderEncoding([], { maxBitrate: 6_000_000, maxFramerate: 30 }, { width: 1920, height: 1080 })).toEqual([])
    // Firefox: a layer LiveKit parked (it cannot switch it off) stays parked.
    const parked: RTCRtpEncodingParameters = { rid: 'q', active: false, scaleResolutionDownBy: 4, maxBitrate: 10 }
    expect(applyScreenShareSenderEncoding([parked, running[1]], { maxBitrate: 5_000_000, maxFramerate: 60 }, { width: 1280, height: 720 }, { keepInactiveLayers: true })[0]).toBe(parked)
  })

  it('sends VP8 shares in two layers that keep motion smooth', () => {
    const options = getScreenSharePublishOptions({
      maxBitrate: 8_000_000,
      maxFramerate: 60,
      contentHint: 'motion',
      degradationPreference: 'maintain-framerate',
    }, 'vp8')

    expect(options).toMatchObject({
      source: Track.Source.ScreenShare,
      simulcast: true,
      videoCodec: 'vp8',
      screenShareEncoding: { maxBitrate: 8_000_000, maxFramerate: 60 },
    })
    // The full picture (the share's own encoding) and a 720p layer for slower lines.
    expect(options.screenShareSimulcastLayers?.map((preset) => ({
      width: preset.width,
      height: preset.height,
      maxFramerate: preset.encoding.maxFramerate,
    }))).toEqual([{ width: 1280, height: 720, maxFramerate: 30 }])
    expect(options.backupCodec).toBe(false)
  })

  it('names the share of a single window, so viewers can tell it from an entire screen', () => {
    const encoding = { maxBitrate: 8_000_000, maxFramerate: 60, contentHint: 'motion', degradationPreference: 'maintain-framerate' } as const
    expect(getScreenSharePublishOptions(encoding, 'h264', { isWindow: true }).name).toBe('window')
    expect(getScreenSharePublishOptions(encoding, 'h264').name).toBeUndefined()
  })

  it('never sends a layer below 720p', () => {
    const layer = (width: number, height: number, maxFramerate: number) => {
      const preset = screenShareSmallLayer({ width, height }, maxFramerate)
      return preset && [preset.width, preset.height, preset.encoding.maxFramerate, preset.encoding.maxBitrate]
    }
    expect(layer(1920, 1080, 60)).toEqual([1280, 720, 30, 1_500_000])
    expect(layer(1080, 1920, 30)).toEqual([720, 1280, 30, 1_500_000])
    // 720p at 60 fps: the same size at half the frames.
    expect(layer(1280, 720, 60)).toEqual([1280, 720, 30, 1_500_000])
    // Smaller windows, and larger ones that would save next to nothing, go out alone.
    expect(layer(1280, 720, 30)).toBeNull()
    expect(layer(1400, 780, 30)).toBeNull()
    expect(layer(800, 600, 60)).toBeNull()
  })

  it('sends a small window in a single layer', () => {
    expect(getScreenSharePublishOptions({
      maxBitrate: 6_000_000,
      maxFramerate: 30,
      contentHint: 'motion',
      degradationPreference: 'maintain-framerate',
    }, 'h264', { isWindow: true, capture: { width: 800, height: 600 } })).toMatchObject({ simulcast: false, screenShareSimulcastLayers: [] })
  })

  it('shares with hardware H.264 where available and keeps VP8 for viewers that cannot decode it', () => {
    const env = {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
      h264Available: true,
      vp9Available: true,
      h264SoftwareAt: null,
      now: Date.now(),
    }
    expect(getPreferredScreenShareCodec(env)).toBe('h264')
    expect(getPreferredScreenShareCodec({ ...env, h264Available: false })).toBe('vp9')
    expect(getPreferredScreenShareCodec({ ...env, h264Available: false, vp9Available: false })).toBe('vp8')

    expect(getScreenSharePublishOptions({
      maxBitrate: 8_000_000,
      maxFramerate: 60,
      contentHint: 'motion',
      degradationPreference: 'maintain-framerate',
    }, 'h264')).toMatchObject({
      videoCodec: 'h264',
      backupCodec: true,
      backupCodecPolicy: BackupCodecPolicy.SIMULCAST,
      scalabilityMode: undefined,
      simulcast: true,
    })
  })

  it('publishes the camera in H.264 with a VP8 backup, or in VP8 alone', () => {
    expect(getCameraPublishOptions('h264')).toMatchObject({
      source: Track.Source.Camera,
      videoEncoding: { maxBitrate: 3_000_000, maxFramerate: 30 },
      videoCodec: 'h264',
      backupCodec: true,
      backupCodecPolicy: BackupCodecPolicy.SIMULCAST,
    })
    expect(getCameraPublishOptions('vp8')).toMatchObject({ videoCodec: 'vp8', backupCodec: false, backupCodecPolicy: undefined })
    expect(getPreferredCameraCodec({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36',
      h264Available: true,
      vp9Available: true,
      h264SoftwareAt: null,
      now: Date.now(),
    })).toBe('vp8')
  })

  it('sends VP9 as one L1T3 stream per layer and lets software VP9 fall back to VP8 for everyone', () => {
    const options = getScreenSharePublishOptions({
      maxBitrate: 8_000_000,
      maxFramerate: 60,
      contentHint: 'motion',
      degradationPreference: 'maintain-framerate',
    }, 'vp9')
    expect(options).toMatchObject({
      videoCodec: 'vp9',
      backupCodec: true,
      backupCodecPolicy: undefined,
      scalabilityMode: 'L1T3',
      simulcast: true,
    })
    expect(options.screenShareSimulcastLayers).toHaveLength(1)
  })

  it('recovers only the active ended microphone in a joined call', () => {
    const activeTrack = { readyState: 'ended' } as MediaStreamTrack
    const staleTrack = { readyState: 'ended' } as MediaStreamTrack

    expect(shouldRecoverMicrophoneTrack(activeTrack, activeTrack, 'voice-1')).toBe(true)
    expect(shouldRecoverMicrophoneTrack(staleTrack, activeTrack, 'voice-1')).toBe(false)
    expect(shouldRecoverMicrophoneTrack(activeTrack, activeTrack, null)).toBe(false)
  })
})

describe('remote media subscriptions', () => {
  it('keeps remote audio subscribed while the app is hidden', () => {
    expect(shouldSubscribeRemoteTrack(Track.Kind.Audio, false)).toBe(true)
  })

  it('pauses remote video while hidden and restores it while visible', () => {
    expect(shouldSubscribeRemoteTrack(Track.Kind.Video, false)).toBe(false)
    expect(shouldSubscribeRemoteTrack(Track.Kind.Video, true)).toBe(true)
  })

  it('keeps user-hidden media unsubscribed even while the app is visible', () => {
    expect(shouldSubscribeRemoteTrack(Track.Kind.Video, true, true)).toBe(false)
    expect(shouldSubscribeRemoteTrack(Track.Kind.Audio, true, true)).toBe(false)
  })

  it('requires an explicit watch action for screen video and audio', () => {
    expect(shouldSubscribeRemotePublication(Track.Source.ScreenShare, Track.Kind.Video, true, false, false)).toBe(false)
    expect(shouldSubscribeRemotePublication(Track.Source.ScreenShareAudio, Track.Kind.Audio, true, false, false)).toBe(false)
    expect(shouldSubscribeRemotePublication(Track.Source.ScreenShare, Track.Kind.Video, true, false, true)).toBe(true)
    expect(shouldSubscribeRemotePublication(Track.Source.ScreenShareAudio, Track.Kind.Audio, true, false, true)).toBe(true)
    expect(shouldSubscribeRemotePublication(Track.Source.ScreenShareAudio, Track.Kind.Audio, false, false, true)).toBe(true)
    expect(shouldSubscribeRemotePublication(Track.Source.ScreenShare, Track.Kind.Video, false, false, true)).toBe(false)
    expect(shouldSubscribeRemotePublication(Track.Source.Microphone, Track.Kind.Audio, false)).toBe(true)
  })

  it('maps camera and screen publications to viewer controls', () => {
    expect(remoteMediaKindForSource(Track.Source.Camera)).toBe('camera')
    expect(remoteMediaKindForSource(Track.Source.ScreenShare)).toBe('screen')
    expect(remoteMediaKindForSource(Track.Source.ScreenShareAudio)).toBe('screen')
    expect(remoteMediaKindForSource(Track.Source.Microphone)).toBeNull()
  })
})

describe('remote LiveKit mute changes', () => {
  function audioTrack(enabled = true) {
    return { kind: 'audio', enabled } as MediaStreamTrack
  }

  function publication(source: Track.Source, mediaStreamTrack: MediaStreamTrack) {
    return {
      source,
      track: { mediaStreamTrack },
    } as unknown as TrackPublication
  }

  it('reapplies deafen after LiveKit reenables a remote microphone on unmute', () => {
    const localParticipant = { identity: 'local' } as Participant
    const remoteParticipant = { identity: 'remote' } as RemoteParticipant
    const onRemotePublicationChanged = vi.fn()
    const handleMuteChanged = createRemoteTrackMuteChangeHandler({
      isLocalParticipant: (participant) => participant === localParticipant,
      isMicrophonePlaybackMuted: () => true,
      onRemotePublicationChanged,
    })
    const microphone = audioTrack(false)

    // RemoteTrack.setMuted(false) enables the MediaStreamTrack before emitting
    // RoomEvent.TrackUnmuted. The handler must reassert the local deafen state.
    microphone.enabled = true
    handleMuteChanged(publication(Track.Source.Microphone, microphone), remoteParticipant)

    expect(microphone.enabled).toBe(false)
    expect(isScreenShareAudioTrack(microphone)).toBe(false)
    expect(onRemotePublicationChanged).toHaveBeenCalledWith(remoteParticipant)
  })

  it('does not suppress screen-share audio or alter local publications', () => {
    const localParticipant = { identity: 'local' } as Participant
    const remoteParticipant = { identity: 'remote' } as RemoteParticipant
    const handleMuteChanged = createRemoteTrackMuteChangeHandler({
      isLocalParticipant: (participant) => participant === localParticipant,
      isMicrophonePlaybackMuted: () => true,
      onRemotePublicationChanged: vi.fn(),
    })
    const screenAudio = audioTrack()
    const localMicrophone = audioTrack()

    handleMuteChanged(publication(Track.Source.ScreenShareAudio, screenAudio), remoteParticipant)
    handleMuteChanged(publication(Track.Source.Microphone, localMicrophone), localParticipant)

    expect(screenAudio.enabled).toBe(true)
    expect(isScreenShareAudioTrack(screenAudio)).toBe(true)
    expect(localMicrophone.enabled).toBe(true)
  })

  it('preserves LiveKit sender mute state when the listener is not deafened', () => {
    const remoteParticipant = { identity: 'remote' } as RemoteParticipant
    const handleMuteChanged = createRemoteTrackMuteChangeHandler({
      isLocalParticipant: () => false,
      isMicrophonePlaybackMuted: () => false,
      onRemotePublicationChanged: vi.fn(),
    })
    const senderMutedMicrophone = audioTrack(false)

    handleMuteChanged(
      publication(Track.Source.Microphone, senderMutedMicrophone),
      remoteParticipant,
    )

    expect(senderMutedMicrophone.enabled).toBe(false)
  })
})

describe('LiveKit voice presence reconciliation', () => {
  beforeEach(() => {
    useAppStore.setState({
      channels: [{
        id: 'voice-channel-1',
        server_id: 'server-1',
        name: 'General',
        channel_type: 'voice',
        category: 'General',
        position: 0,
      }],
      channelsByServerId: {},
      voiceStates: {},
      voiceStateServerIds: {},
      voiceChannelActiveSince: {},
    })
  })

  it('counts the connected local participant together with current remotes', () => {
    expect(getLiveKitParticipantCount('connected', 2)).toBe(3)
    expect(getLiveKitParticipantCount('reconnecting', 2)).toBe(3)
    expect(getLiveKitParticipantCount('disconnected', 2)).toBe(0)
  })

  it('updates sidebar presence immediately from LiveKit participant events', () => {
    reconcileLiveKitVoicePresence('user-1', 'voice-channel-1', true)

    expect(useAppStore.getState().voiceStates['user-1']).toBe('voice-channel-1')
    expect(useAppStore.getState().voiceStateServerIds['user-1']).toBe('server-1')

    reconcileLiveKitVoicePresence('user-1', 'voice-channel-1', false)

    expect(useAppStore.getState().voiceStates['user-1']).toBeNull()
    expect(useAppStore.getState().voiceStateServerIds['user-1']).toBeNull()
  })

  it('does not let a stale disconnect clear presence after a channel move', () => {
    useAppStore.setState({
      voiceStates: { 'user-1': 'voice-channel-2' },
      voiceStateServerIds: { 'user-1': 'server-2' },
    })

    reconcileLiveKitVoicePresence('user-1', 'voice-channel-1', false)

    expect(useAppStore.getState().voiceStates['user-1']).toBe('voice-channel-2')
    expect(useAppStore.getState().voiceStateServerIds['user-1']).toBe('server-2')
  })
})

describe('resyncVoiceStateAfterReconnect', () => {
  it('re-sends voice join and control state after WebSocket reconnect', () => {
    const send = vi.fn()

    resyncVoiceStateAfterReconnect({
      channelId: 'voice-channel-1',
      roomState: 'connected',
      participantSid: 'PA_current',
      control: {
        muted: true,
        deafened: false,
        screenSharing: true,
        cameraOn: true,
      },
      send,
    })

    expect(send).toHaveBeenNthCalledWith(1, 'JoinVoice', {
      channel_id: 'voice-channel-1',
      participant_sid: 'PA_current',
    })
    expect(send).toHaveBeenNthCalledWith(2, 'SetVoiceControl', {
      muted: true,
      deafened: false,
      screen_sharing: true,
      camera_on: true,
    })
  })

  it('defaults missing voice controls to false', () => {
    const send = vi.fn()

    resyncVoiceStateAfterReconnect({
      channelId: 'voice-channel-1',
      roomState: 'connected',
      control: null,
      send,
    })

    expect(send).toHaveBeenNthCalledWith(2, 'SetVoiceControl', {
      muted: false,
      deafened: false,
      screen_sharing: false,
      camera_on: false,
    })
  })

  it('does not resync when no voice channel is joined', () => {
    const send = vi.fn()

    resyncVoiceStateAfterReconnect({
      channelId: null,
      roomState: 'connected',
      control: null,
      send,
    })

    expect(send).not.toHaveBeenCalled()
  })

  it('does not resync when the media room is gone', () => {
    const send = vi.fn()

    resyncVoiceStateAfterReconnect({
      channelId: 'voice-channel-1',
      roomState: null,
      control: null,
      send,
    })

    expect(send).not.toHaveBeenCalled()
  })

  it('does not resync when the media room is disconnected', () => {
    const send = vi.fn()

    resyncVoiceStateAfterReconnect({
      channelId: 'voice-channel-1',
      roomState: 'disconnected',
      control: null,
      send,
    })

    expect(send).not.toHaveBeenCalled()
  })
})

describe('final LiveKit disconnect reconciliation', () => {
  it('leaves signaling presence after the media room is permanently disconnected', () => {
    const leaveVoice = vi.fn()

    expect(reconcileFinalMediaDisconnect({
      channelId: 'voice-channel-1',
      alreadyReconciled: false,
      isCurrentRoom: true,
      leaveVoice,
    })).toBe(true)

    expect(leaveVoice).toHaveBeenCalledOnce()
    expect(leaveVoice).toHaveBeenCalledWith({
      skipLeaveSound: true,
      skipRoomDisconnect: true,
    })
  })

  it('does not emit duplicate leave events for the same disconnect', () => {
    const leaveVoice = vi.fn()

    expect(reconcileFinalMediaDisconnect({
      channelId: 'voice-channel-1',
      alreadyReconciled: true,
      isCurrentRoom: true,
      leaveVoice,
    })).toBe(false)
    expect(leaveVoice).not.toHaveBeenCalled()
  })

  it('does not emit leave when no voice presence is active', () => {
    const leaveVoice = vi.fn()

    expect(reconcileFinalMediaDisconnect({
      channelId: null,
      alreadyReconciled: false,
      isCurrentRoom: true,
      leaveVoice,
    })).toBe(false)
    expect(leaveVoice).not.toHaveBeenCalled()
  })

  it('ignores a delayed disconnect event from a previous room', () => {
    const leaveVoice = vi.fn()

    expect(reconcileFinalMediaDisconnect({
      channelId: 'voice-channel-2',
      alreadyReconciled: false,
      isCurrentRoom: false,
      leaveVoice,
    })).toBe(false)
    expect(leaveVoice).not.toHaveBeenCalled()
  })
})

describe('remote media start cues', () => {
  it('creates stable remote media cue keys', () => {
    expect(remoteMediaStartCueKey('user-1', 'camera')).toBe('user-1:camera')
    expect(remoteMediaStartCueKey('user-1', 'screen')).toBe('user-1:screen')
  })

  it('does not play during initial remote media hydration', () => {
    const seen = new Set<string>()

    expect(shouldPlayRemoteMediaStartCue(seen, 'user-1', 'screen', false)).toBe(false)
    expect(seen.has('user-1:screen')).toBe(true)
  })

  it('plays once when remote media starts after voice is ready', () => {
    const seen = new Set<string>()

    expect(shouldPlayRemoteMediaStartCue(seen, 'user-1', 'screen', true)).toBe(true)
    expect(shouldPlayRemoteMediaStartCue(seen, 'user-1', 'screen', true)).toBe(false)
  })

  it('keeps camera cues local and broadcasts only screen-share cues', () => {
    expect(remoteMediaVoiceCue('camera', 'start')).toBeNull()
    expect(remoteMediaVoiceCue('camera', 'stop')).toBeNull()
    expect(remoteMediaVoiceCue('screen', 'start')).toBe('screen-start')
    expect(remoteMediaVoiceCue('screen', 'stop')).toBe('screen-stop')
  })

  it('plays a remote screen-stop cue once after an active share ends', () => {
    const seen = new Set<string>(['user-1:screen'])

    expect(shouldPlayRemoteMediaStopCue(seen, 'user-1', 'screen', true)).toBe(true)
    expect(shouldPlayRemoteMediaStopCue(seen, 'user-1', 'screen', true)).toBe(false)
  })

  it('clears initial screen-share state without a stop cue before voice is ready', () => {
    const seen = new Set<string>(['user-1:screen'])

    expect(shouldPlayRemoteMediaStopCue(seen, 'user-1', 'screen', false)).toBe(false)
    expect(seen.has('user-1:screen')).toBe(false)
  })

  it('can play again after the remote media key is cleared', () => {
    const seen = new Set<string>()

    expect(shouldPlayRemoteMediaStartCue(seen, 'user-1', 'screen', true)).toBe(true)
    clearRemoteMediaStartCue(seen, 'user-1', 'screen')
    expect(shouldPlayRemoteMediaStartCue(seen, 'user-1', 'screen', true)).toBe(true)
  })

  it('clears all media cue keys for a peer', () => {
    const seen = new Set<string>(['user-1:camera', 'user-1:screen', 'user-2:camera'])

    clearRemoteMediaStartCue(seen, 'user-1')

    expect(seen.has('user-1:camera')).toBe(false)
    expect(seen.has('user-1:screen')).toBe(false)
    expect(seen.has('user-2:camera')).toBe(true)
  })
})

describe('voice join retry', () => {
  it('retries a connection that timed out or dropped, but not a refusal', () => {
    expect(isRetryableVoiceJoinError(new Error('LiveKit connection timeout after 15 seconds'))).toBe(true)
    expect(isRetryableVoiceJoinError(new Error('LiveKit disconnected before voice presence was registered'))).toBe(true)
    expect(isRetryableVoiceJoinError(ConnectionError.timeout('signal timed out'))).toBe(true)
    expect(isRetryableVoiceJoinError(ConnectionError.notAllowed('token rejected', 401))).toBe(false)
    expect(isRetryableVoiceJoinError(ConnectionError.cancelled('cancelled'))).toBe(false)
    expect(isRetryableVoiceJoinError(new Error('CONNECTION_ERROR:The server did not respond in time.'))).toBe(true)
    expect(isRetryableVoiceJoinError(new Error('Permission denied'))).toBe(false)
    expect(isRetryableVoiceJoinError('LiveKit connection timeout')).toBe(false)
  })
})
