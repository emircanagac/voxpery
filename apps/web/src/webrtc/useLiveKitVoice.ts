import { t } from '../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioPresets,
  BackupCodecPolicy,
  ConnectionError,
  ConnectionErrorReason,
  ConnectionQuality,
  ConnectionState,
  DisconnectReason,
  isBrowserSupported,
  LocalAudioTrack,
  RemoteParticipant,
  RemoteVideoTrack,
  Room,
  RoomEvent,
  setLogLevel,
  Track,
  VideoPreset,
  type Participant,
  type RemoteTrackPublication,
  type TrackPublication,
  type TrackPublishOptions,
  type VideoCodec,
} from 'livekit-client'
// Imported directly so voice-only API calls stay out of the startup bundle.
import { webrtcApi } from '../api/webrtc'
import { useAuthStore } from '../stores/auth'
import { useAppStore } from '../stores/app'
import { setVoiceSessionActive, useSocketStore } from '../stores/socket'
import { useToastStore } from '../stores/toast'
import { useFeatureStore } from '../stores/features'
import { startRemoteSpeakingMonitor } from './audioLevelMonitor'
import { createBackgroundMicrophoneSwitch } from './backgroundMicrophone'
import {
  resumeVoiceAudioContext,
  useAudioEngine,
} from './hooks/useAudioEngine'
import { shouldUseLightweightMobileVoicePipeline } from './mobileVoicePipeline'
import { useLocalMedia, type ScreenShareCaptureResult } from './hooks/useLocalMedia'
import { readCaptureSize, type CaptureSize } from './captureSize'
import { watchUploadBandwidth } from './uploadBandwidth'
import { createRemoteVideoRecovery, type LoweredVideoCause, type RemoteVideo } from './remoteVideoRecovery'
import { watchShareFrameDrops } from './screenShareFrameDrops'
import { storeScreenShareQuality, type ScreenShareQuality } from './screenShareQuality'
import { forgetVoiceCall, rememberVoiceCall, takeAbandonedVoiceCall, VOICE_CALL_BEAT_MS } from './abandonedVoiceCall'
import { isTauri } from '../secureStorage'
import { useVoiceActivity } from './hooks/useVoiceActivity'
import { useMicrophoneRecovery } from './hooks/useMicrophoneRecovery'
import { useVoiceForegroundRecovery } from './hooks/useVoiceForegroundRecovery'
import type { VoiceNetworkProbeProps } from './VoiceNetworkProbe'
import { getStoredVoiceInputDeviceId, isStoredEchoCancellationEnabled, VOICE_SETTINGS_CHANGED_EVENT } from '../voiceDevices'
import {
  getStoredVoiceInputProfile,
  getStoredVoiceSuppressionTuning,
  shouldRebuildSuppressionPipeline,
} from './voiceInputProfile'
import { getVoiceDiagnosticsSnapshot, updateVoiceDiagnostics } from './voiceDiagnostics'
import {
  chooseVideoCodec,
  detectVideoEncoder,
  preferH264HighProfile,
  preferredVideoCodec,
  rememberSoftwareH264,
  type VideoCodecEnvironment,
  type VideoEncoderKind,
  type VideoSourceKind,
} from './hardwareVideoCodec'
import { createVoiceJoinTiming, type VoiceJoinStage } from './voiceJoinTiming'
import { rememberLivekitUrl } from './voiceConnectionPrewarm'
import { answerVoiceDeparture, RETURN_TO_CALL_TIMEOUT_MS } from './voiceDeparture'
import {
  getRemoteMicrophoneAudioTracks,
  isScreenShareAudioTrack,
  markRemoteAudioTrackSource,
  markRemoteVideoTrackSource,
  markWindowShareTrack,
  setRemoteMicrophoneStreamsPlaybackMuted,
  setRemoteMicrophoneTrackPlaybackMuted,
  WINDOW_SHARE_TRACK_NAME,
  type RemoteMediaKind,
  remoteVideoKey,
} from './remoteMediaControls'
import { reportObservabilityEvent } from '../observability'
import { associateLiveKitVideoTrack } from './livekitVideoAttachment'
import { createRemoteScreenWatchdog, type RemoteScreenPicture, type RemoteScreenWatchdog } from './remoteScreenWatchdog'
import { preloadRnnoise } from './rnnoise'
import { MicrophoneBlockedError } from './microphoneBlocked'
import { isServerConnectionError } from '../connectionError'
import { LEAVE_VOICE_FOR_EXIT_EVENT, type LeaveVoiceForExitDetail } from '../voiceExit'
import { holdSharedAudioContext } from '../sharedAudioContext'
import { joinVoiceChannelInPlace } from '../components/voiceChannelNavigation'

if (import.meta.env.PROD) {
  setLogLevel('silent')
}

type PeerId = string
type RemoteMediaStartCueKind = 'camera' | 'screen'
type RemoteMediaCuePhase = 'start' | 'stop'

export const LIVEKIT_AUTO_SUBSCRIBE = true
export const REMOTE_PARTICIPANT_LEAVE_GRACE_MS = 3_000
/** A share published again this soon (its codec changed, or it was restarted) keeps its viewers. */
export const SCREEN_REPUBLISH_GRACE_MS = 5_000
/** How long a watched share is expected back after the network of the person sharing it went away. */
export const SCREEN_RETURN_GRACE_MS = 60_000

/** A join superseded by leave, unmount or a newer join; it releases its own media silently. */
class VoiceJoinCancelledError extends Error {}
class VoiceJoinStalledError extends Error {}

/** A join step (other than the microphone prompt) that makes no progress for this long is stuck. */
const VOICE_JOIN_STALL_MS = 20_000
/**
 * Adaptive stream asks the server for a video's tile size times this density. Eight lifts even a
 * 160 px mini player above the largest layer a share or camera sends, so viewers get the
 * publisher's top layer whatever the size of their tile; the server still lowers it when a viewer's
 * connection cannot carry it, and video that is off screen or in a background page still pauses.
 */
const VIEWER_PIXEL_DENSITY = 8
const VOICE_JOIN_STALLED_MESSAGE = t('Joining voice stopped responding. Try again.')

/** A connection that timed out or dropped while joining; a refusal or a removal is final. */
export function isRetryableVoiceJoinError(error: unknown): boolean {
  if (error instanceof ConnectionError) {
    return error.reason === ConnectionErrorReason.ServerUnreachable
      || error.reason === ConnectionErrorReason.Timeout
      || error.reason === ConnectionErrorReason.WebSocket
      || error.reason === ConnectionErrorReason.InternalError
  }
  return isServerConnectionError(error) || (
    error instanceof Error && /^LiveKit (connection timeout|disconnected before voice presence)/.test(error.message)
  )
}

type VoiceControlState = {
  muted?: boolean
  deafened?: boolean
  screenSharing?: boolean
  cameraOn?: boolean
} | null | undefined

export function voiceJoinModeration(
  selfMuted: boolean,
  selfDeafened: boolean,
  serverMuted: boolean,
  serverDeafened: boolean,
) {
  return {
    canPublishMicrophone: !serverMuted && !serverDeafened,
    muted: selfMuted || selfDeafened || serverMuted || serverDeafened,
    deafened: selfDeafened || serverDeafened,
  }
}

type RemoteTrackMuteChangeHandlerOptions = {
  isLocalParticipant: (participant: Participant) => boolean
  isMicrophonePlaybackMuted: () => boolean
  onRemotePublicationChanged: (participant: RemoteParticipant) => void
}

export function createRemoteTrackMuteChangeHandler({
  isLocalParticipant,
  isMicrophonePlaybackMuted,
  onRemotePublicationChanged,
}: RemoteTrackMuteChangeHandlerOptions) {
  return (publication: TrackPublication, participant: Participant): void => {
    if (isLocalParticipant(participant)) return

    const mediaTrack = publication.track?.mediaStreamTrack
    if (mediaTrack?.kind === 'audio') {
      const source = publication.source === Track.Source.ScreenShareAudio ? 'screen' : 'voice'
      markRemoteAudioTrackSource(mediaTrack, source)
      if (source === 'voice' && isMicrophonePlaybackMuted()) {
        setRemoteMicrophoneTrackPlaybackMuted(mediaTrack, true)
      }
    }

    onRemotePublicationChanged(participant as RemoteParticipant)
  }
}

/** Speech: the microphone chain already cuts everything above 7.6 kHz, which 48 kbit/s carries whole. */
const MICROPHONE_AUDIO_PRESET = AudioPresets.music

export function getMicrophonePublishOptions(): TrackPublishOptions {
  return {
    source: Track.Source.Microphone,
    audioPreset: MICROPHONE_AUDIO_PRESET,
    dtx: true,
    red: true,
    forceStereo: false,
  }
}

export function getScreenShareAudioPublishOptions(): TrackPublishOptions {
  return {
    source: Track.Source.ScreenShareAudio,
    audioPreset: AudioPresets.musicHighQualityStereo,
    dtx: false,
    red: true,
    forceStereo: true,
  }
}

export function getLiveKitParticipantCount(roomState: string, remoteParticipantCount: number): number {
  const hasLocalParticipant = roomState === 'connected'
    || roomState === 'reconnecting'
    || roomState === 'signalReconnecting'
  return hasLocalParticipant ? remoteParticipantCount + 1 : 0
}

function getVoiceChannelServerId(channelId: string): string | null {
  const store = useAppStore.getState()
  const currentChannel = store.channels.find((channel) => channel.id === channelId)
  if (currentChannel) return currentChannel.server_id

  for (const [serverId, channels] of Object.entries(store.channelsByServerId)) {
    if (channels.some((channel) => channel.id === channelId)) return serverId
  }
  return null
}

/** True while LiveKit events write voice presence, so listeners can tell them from server updates. */
let applyingLiveKitPresence = false

export function reconcileLiveKitVoicePresence(
  participantId: string,
  channelId: string,
  connected: boolean,
): void {
  if (!participantId || !channelId) return

  const store = useAppStore.getState()
  applyingLiveKitPresence = true
  try {
    if (connected) {
      store.setVoiceState(participantId, channelId)
      store.setVoiceStateServerId(participantId, getVoiceChannelServerId(channelId))
      return
    }

    if (store.voiceStates[participantId] !== channelId) return
    store.setVoiceState(participantId, null)
    store.setVoiceStateServerId(participantId, null)
  } finally {
    applyingLiveKitPresence = false
  }
}

type ScreenShareEncoding = {
  maxBitrate: number
  maxFramerate: number
  contentHint: 'detail' | 'motion'
  degradationPreference: 'maintain-resolution' | 'maintain-framerate'
}

export interface ScreenShareStartResult {
  hasAudio: boolean
  audioPublished: boolean
}

/** What a viewer on a slower line gets of a share. */
const SCREEN_SHARE_720P = { width: 1280, height: 720, maxBitrate: 1_500_000, maxFramerate: 30 }

/** How much a capture shrinks to fit 1280x720 (720x1280 for a portrait one); never enlarged. */
function screenShareSmallLayerScale({ width, height }: CaptureSize): number {
  return Math.max(
    1,
    Math.max(width, height) / SCREEN_SHARE_720P.width,
    Math.min(width, height) / SCREEN_SHARE_720P.height,
  )
}

/**
 * The second layer of a share, or none. It fits 720p at 30 fps: a share never gets smaller than
 * that for anyone, a line too slow for it freezes the picture. A 60 fps share that is 720p itself
 * gets a layer of the same size at half the frames. A window hardly larger than 720p (or smaller)
 * at 30 fps goes out alone, since a second layer would save nothing.
 */
export function screenShareSmallLayer(capture: CaptureSize, maxFramerate: number): VideoPreset | null {
  const scale = screenShareSmallLayerScale(capture)
  const is720p60 = maxFramerate >= 50 && Math.max(capture.width, capture.height) >= SCREEN_SHARE_720P.width * 0.9
  if (scale < 1.2 && !is720p60) return null
  return new VideoPreset(
    Math.round(capture.width / scale),
    Math.round(capture.height / scale),
    SCREEN_SHARE_720P.maxBitrate,
    SCREEN_SHARE_720P.maxFramerate,
  )
}

/**
 * Sets a running share's sender to a new quality without publishing it again: the full layer gets
 * the new bitrate and frame rate cap, the small layer stays 720p for the new capture size (sized
 * the way LiveKit sizes it on publish). LiveKit orders the layers from small to full and its
 * dynacast only switches them on and off, so these values stay. On Firefox, which cannot switch a
 * layer off, LiveKit parks an unwatched layer at a tiny size instead (`keepInactiveLayers`): that
 * layer is left parked, and LiveKit restores it from its own copy of the encodings.
 */
export function applyScreenShareSenderEncoding(
  encodings: RTCRtpEncodingParameters[],
  encoding: Pick<ScreenShareEncoding, 'maxBitrate' | 'maxFramerate'>,
  capture: CaptureSize,
  { keepInactiveLayers = false }: { keepInactiveLayers?: boolean } = {},
): RTCRtpEncodingParameters[] {
  return encodings.map((item, index) => {
    if (keepInactiveLayers && item.active === false) return item
    if (index === encodings.length - 1) return { ...item, maxBitrate: encoding.maxBitrate, maxFramerate: encoding.maxFramerate }
    return {
      ...item,
      scaleResolutionDownBy: screenShareSmallLayerScale(capture),
      maxBitrate: SCREEN_SHARE_720P.maxBitrate,
      maxFramerate: Math.min(encoding.maxFramerate, SCREEN_SHARE_720P.maxFramerate),
    }
  })
}

/** H.264 where the graphics card can encode it, otherwise VP9 or VP8 (see hardwareVideoCodec.ts). */
export function getPreferredScreenShareCodec(env?: VideoCodecEnvironment): VideoCodec {
  return env ? chooseVideoCodec('screen', env) : preferredVideoCodec('screen')
}

/** H.264 where the graphics card can encode it, otherwise VP8 (see hardwareVideoCodec.ts). */
export function getPreferredCameraCodec(env?: VideoCodecEnvironment): VideoCodec {
  return env ? chooseVideoCodec('camera', env) : preferredVideoCodec('camera')
}

/** The camera keeps LiveKit's three simulcast layers (720p, 360p and 180p) in either codec. */
export function getCameraPublishOptions(codec: VideoCodec = getPreferredCameraCodec()): TrackPublishOptions {
  return {
    source: Track.Source.Camera,
    videoEncoding: { maxBitrate: 3_000_000, maxFramerate: 30 },
    videoCodec: codec,
    // Viewers that cannot decode H.264 get VP8 while the others keep H.264 (see the screen share).
    backupCodec: codec === 'h264',
    backupCodecPolicy: codec === 'h264' ? BackupCodecPolicy.SIMULCAST : undefined,
  }
}

/**
 * A share goes out in two layers: the full picture and a 720p one (see `screenShareSmallLayer`).
 * Viewers get the one that fits their tile and connection, and dynacast stops a layer nobody
 * watches. VP9 sends one L1T3 stream per layer; where the browser or the LiveKit server cannot,
 * LiveKit sends a single one.
 */
export function getScreenSharePublishOptions(
  encoding: ScreenShareEncoding,
  codec: VideoCodec = getPreferredScreenShareCodec(),
  { isWindow = false, capture = { width: 1920, height: 1080 } }: { isWindow?: boolean; capture?: CaptureSize } = {},
): TrackPublishOptions {
  const smallLayer = screenShareSmallLayer(capture, encoding.maxFramerate)
  const usesSvc = codec === 'vp9' || codec === 'av1'
  return {
    source: Track.Source.ScreenShare,
    name: isWindow ? WINDOW_SHARE_TRACK_NAME : undefined,
    screenShareEncoding: {
      maxBitrate: encoding.maxBitrate,
      maxFramerate: encoding.maxFramerate,
    },
    screenShareSimulcastLayers: smallLayer ? [smallLayer] : [],
    degradationPreference: encoding.degradationPreference,
    videoCodec: codec,
    // Viewers that cannot decode the codec (such as a browser built without H.264) get VP8. The
    // server asks for it only while such a viewer watches.
    backupCodec: codec !== 'vp8',
    // Hardware H.264 goes on for the other viewers meanwhile; a software VP9 share switches to the
    // cheaper VP8 for everyone instead.
    backupCodecPolicy: codec === 'h264' ? BackupCodecPolicy.SIMULCAST : undefined,
    scalabilityMode: usesSvc ? 'L1T3' : undefined,
    simulcast: smallLayer !== null,
  }
}

export function shouldRecoverMicrophoneTrack(
  endedTrack: MediaStreamTrack,
  currentTrack: MediaStreamTrack | null,
  joinedChannelId: string | null,
): boolean {
  return !!joinedChannelId
    && endedTrack === currentTrack
    && endedTrack.readyState === 'ended'
}

export function shouldSubscribeRemoteTrack(
  kind: Track.Kind,
  appVisible: boolean,
  userHidden = false,
): boolean {
  if (userHidden) return false
  return kind === Track.Kind.Audio || appVisible
}

export function shouldSubscribeRemotePublication(
  source: Track.Source,
  kind: Track.Kind,
  appVisible: boolean,
  userHidden = false,
  screenShareWatched = false,
): boolean {
  if (source === Track.Source.ScreenShareAudio) return !userHidden && screenShareWatched
  if (source === Track.Source.ScreenShare) return !userHidden && appVisible && screenShareWatched
  return shouldSubscribeRemoteTrack(kind, appVisible, userHidden)
}

/** Whether the picture of a watched screen share arrives (remoteScreenWatchdog.ts). A remote track is
 * muted until its first packets arrive. */
export function remoteScreenPicture(
  publication: Pick<RemoteTrackPublication, 'track' | 'isEnabled'> | undefined,
  requested: boolean,
): RemoteScreenPicture {
  if (!publication || !requested) return 'paused'
  if (!publication.track) return 'waiting'
  if (!publication.track.mediaStreamTrack.muted) return 'playing'
  // Adaptive stream pauses a video that is not on screen, so nothing is due to arrive.
  return publication.isEnabled ? 'waiting' : 'paused'
}

/** The parts of LiveKit's publication that only its own code reads and writes. */
type PublicationInternals = {
  videoDimensionsAdaptiveStream?: { width: number; height: number }
  requestedDisabled?: boolean
}

/** A video that may be brought back to full quality (remoteVideoRecovery.ts), or null when it has one layer or is not shown. */
export function toRecoverableVideo(publication: RemoteTrackPublication, participant: Participant): RemoteVideo | null {
  const kind = remoteMediaKindForSource(publication.source)
  const track = publication.videoTrack
  if (!kind || !(track instanceof RemoteVideoTrack) || publication.isMuted || !publication.isEnabled) return null
  if ((publication.trackInfo?.layers.length ?? 0) < 2) return null
  const internals = publication as unknown as PublicationInternals
  return {
    key: remoteVideoKey(participant.identity, kind),
    layerScales: (full) => kind === 'screen' ? [screenShareSmallLayerScale(full), 1] : [4, 2, 1],
    readPicture: async () => {
      const stats = await track.getReceiverStats()
      return {
        received: stats?.frameWidth && stats.frameHeight ? { width: stats.frameWidth, height: stats.frameHeight } : null,
        published: publication.dimensions ?? null,
        tile: internals.videoDimensionsAdaptiveStream,
        paused: track.streamState === Track.StreamState.Paused,
      }
    },
    isSenderLineWeak: () => isLineWeak(participant.connectionQuality),
    refresh: () => {
      publication.setEnabled(false)
      setTimeout(() => {
        if (!publication.isDesired) return
        // `setEnabled(true)` would end adaptive stream's own pausing of a video that is not on screen.
        internals.requestedDisabled = undefined
        publication.emitTrackUpdate()
      }, VIDEO_REFRESH_MS)
    },
  }
}

const VIDEO_REFRESH_MS = 300

/**
 * While deafened, the server keeps other people's microphones to itself instead of sending what
 * nobody hears. The subscription stays, so the sound is back at once.
 */
function syncMicrophoneDownload(publication: RemoteTrackPublication, deafened: boolean) {
  if (publication.source !== Track.Source.Microphone || !publication.isDesired) return
  if (publication.isEnabled === deafened) publication.setEnabled(!deafened)
}

function isLineWeak(quality: ConnectionQuality): boolean {
  return quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost
}

export function remoteMediaKindForSource(source: Track.Source): RemoteMediaKind | null {
  if (source === Track.Source.Camera) return 'camera'
  if (source === Track.Source.ScreenShare || source === Track.Source.ScreenShareAudio) return 'screen'
  return null
}

export function cloneLiveMicrophoneStream(track: MediaStreamTrack | null): MediaStream | undefined {
  if (!track || track.readyState !== 'live') return undefined
  return new MediaStream([track.clone()])
}

interface VoiceReconnectResyncOptions {
  channelId: string | null
  roomState: string | null
  participantSid?: string | null
  control: VoiceControlState
  send: (type: string, data: unknown) => void
}

interface FinalMediaDisconnectReconcileOptions {
  channelId: string | null
  alreadyReconciled: boolean
  isCurrentRoom: boolean
  leaveVoice: (options: { skipLeaveSound: boolean; skipRoomDisconnect: boolean }) => void
}

export function reconcileFinalMediaDisconnect({
  channelId,
  alreadyReconciled,
  isCurrentRoom,
  leaveVoice,
}: FinalMediaDisconnectReconcileOptions): boolean {
  if (!channelId || alreadyReconciled || !isCurrentRoom) return false

  leaveVoice({ skipLeaveSound: true, skipRoomDisconnect: true })
  return true
}

/** Someone else ended the call, or this device did: everything other than a lost connection. */
const DELIBERATE_DISCONNECTS: ReadonlySet<DisconnectReason> = new Set([
  DisconnectReason.CLIENT_INITIATED,
  DisconnectReason.DUPLICATE_IDENTITY,
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
])

export function isLostCall(reason: DisconnectReason | undefined): boolean {
  return reason === undefined || !DELIBERATE_DISCONNECTS.has(reason)
}

const LOST_CALL_TOAST = 'voice-call-lost'

/** The call ended because the network was away too long: say so and offer the way back. */
function announceLostCall(channelId: string): void {
  useToastStore.getState().pushToast({
    key: LOST_CALL_TOAST,
    level: 'error',
    title: t('Your voice call ended'),
    message: t('The connection was gone for too long.'),
    action: { label: t('Join again'), onSelect: () => void joinVoiceChannelInPlace(channelId) },
  }, Infinity)
}

export function resyncVoiceStateAfterReconnect({
  channelId,
  roomState,
  participantSid,
  control,
  send,
}: VoiceReconnectResyncOptions): void {
  if (!channelId || !roomState || roomState === 'disconnected') return

  send('JoinVoice', {
    channel_id: channelId,
    ...(participantSid ? { participant_sid: participantSid } : {}),
  })
  send('SetVoiceControl', {
    muted: !!control?.muted,
    deafened: !!control?.deafened,
    screen_sharing: !!control?.screenSharing,
    camera_on: !!control?.cameraOn,
  })
}

export function remoteMediaStartCueKey(peerId: string, kind: RemoteMediaStartCueKind): string {
  return `${peerId}:${kind}`
}

export function shouldPlayRemoteMediaStartCue(
  seenKeys: Set<string>,
  peerId: string,
  kind: RemoteMediaStartCueKind,
  cueReady: boolean,
): boolean {
  const key = remoteMediaStartCueKey(peerId, kind)
  if (seenKeys.has(key)) return false
  seenKeys.add(key)
  return cueReady
}

export function remoteMediaVoiceCue(
  kind: RemoteMediaStartCueKind,
  phase: RemoteMediaCuePhase,
): 'screen-start' | 'screen-stop' | null {
  if (kind !== 'screen') return null
  return phase === 'start' ? 'screen-start' : 'screen-stop'
}

export function shouldPlayRemoteMediaStopCue(
  seenKeys: Set<string>,
  peerId: string,
  kind: RemoteMediaStartCueKind,
  cueReady: boolean,
): boolean {
  const wasActive = seenKeys.delete(remoteMediaStartCueKey(peerId, kind))
  return wasActive && cueReady
}

export function clearRemoteMediaStartCue(
  seenKeys: Set<string>,
  peerId: string,
  kind?: RemoteMediaStartCueKind,
): void {
  if (kind) {
    seenKeys.delete(remoteMediaStartCueKey(peerId, kind))
    return
  }
  seenKeys.delete(remoteMediaStartCueKey(peerId, 'camera'))
  seenKeys.delete(remoteMediaStartCueKey(peerId, 'screen'))
}

export type CameraFacingMode = 'user' | 'environment'

export function nextCameraFacingMode(current: CameraFacingMode): CameraFacingMode {
  return current === 'user' ? 'environment' : 'user'
}

function cameraFacingModeFromTrack(
  track: MediaStreamTrack,
  fallback: CameraFacingMode,
): CameraFacingMode {
  const facingMode = track.getSettings().facingMode
  return facingMode === 'environment' ? 'environment' : facingMode === 'user' ? 'user' : fallback
}

export interface UseLiveKitVoiceState {
  joinedChannelId: string | null
  isJoining: boolean
  /** Joined without a microphone (none, not allowed, or busy): the user only listens. */
  microphoneUnavailable: boolean
  localStream: MediaStream | null
  screenStream: MediaStream | null
  isScreenSharing: boolean
  cameraStream: MediaStream | null
  cameraFacingMode: CameraFacingMode
  canSwitchCamera: boolean
  remoteStreams: Map<PeerId, MediaStream>
  remoteScreenTrackIds: Set<string>
  watchedRemoteScreenPeerIds: Set<PeerId>
  /** Watched screen shares whose picture did not arrive, even after the subscription was renewed. */
  stalledRemoteScreenPeerIds: Set<PeerId>
  /** Shares and cameras (`remoteVideoKey`) that come in a lower quality for now, and whose line causes it. */
  loweredRemoteVideos: Map<string, LoweredVideoCause>
  /** How long the last successful join took, in milliseconds, while that call lasts. */
  lastJoinMs: number | null
  lastError: string | null
  livekit: {
    roomState: string
    participants: number
    remoteStreams: number
  }
  diagnostics: {
    enabled: boolean
    voiceMode: 'voice_activity' | 'push_to_talk'
  }
}

export function useLiveKitVoice() {
  const { user, token } = useAuthStore()
  const syncedJoinedVoiceChannelId = useAppStore((s) => s.joinedVoiceChannelId)
  const { send, subscribe, isConnected, onReconnect, replaceStalledConnection } = useSocketStore()
  const userId = user?.id ?? null
  const mobileOptimizedVoice = useMemo(() => shouldUseLightweightMobileVoicePipeline(), [])

  const roomRef = useRef<Room | null>(null)
  const localAudioTrackRef = useRef<LocalAudioTrack | null>(null)
  const unpublishedMicTrackRef = useRef<MediaStreamTrack | null>(null)
  const micPublishInFlightRef = useRef(false)
  // Set while the user is in voice without a microphone; nothing captures one until they ask.
  const listenOnlyRef = useRef(false)
  const localCameraTrackRef = useRef<MediaStreamTrack | null>(null)
  const localScreenTracksRef = useRef<MediaStreamTrack[]>([])
  /** Change with every share or camera start and stop, so a late encoder check leaves a newer one alone. */
  const screenShareRunRef = useRef(0)
  const cameraRunRef = useRef(0)
  const stopCameraRef = useRef<() => void>(() => {})

  const rawMicTrackRef = useRef<MediaStreamTrack | null>(null)
  const inputGainNodeRef = useRef<GainNode | null>(null)
  const gateCancelRef = useRef<(() => void) | null>(null)
  const vadStreamRef = useRef<MediaStream | null>(null)
  // Publishes the phone microphone without Web Audio while Voxpery is hidden.
  const [backgroundMicSwitch] = useState(createBackgroundMicrophoneSwitch)

  const remoteStreamsRef = useRef<Map<PeerId, MediaStream>>(new Map())
  const remoteMicrophonePlaybackMutedRef = useRef(false)
  const remoteMonitorCleanupsRef = useRef<Map<PeerId, () => void>>(new Map())
  const remoteMediaStartCueKeysRef = useRef<Set<string>>(new Set())
  const remoteMediaStartCueReadyRef = useRef(false)
  const remoteScreenStopCueTimersRef = useRef<Map<PeerId, ReturnType<typeof setTimeout>>>(new Map())
  const participantCueCleanupRef = useRef<(() => void) | null>(null)
  const remoteSubscriptionRetryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const userHiddenRemoteMediaKeysRef = useRef<Set<string>>(new Set())
  const watchedRemoteScreenPeerIdsRef = useRef<Set<PeerId>>(new Set())
  /** Watched shares that were just unpublished: watching goes on if they come back in time. */
  const screenRepublishTimersRef = useRef<Map<PeerId, ReturnType<typeof setTimeout>>>(new Map())
  const joinedChannelIdRef = useRef<string | null>(null)
  const finalMediaDisconnectReconciledRef = useRef(false)
  const voiceSessionMovedHandlerRef = useRef<() => void>(() => {})
  /** The channel a moderator just removed this user from, until the departure arrives. */
  const moderatorRemovalRef = useRef<string | null>(null)
  /** When LiveKit or the live connection last came back after an outage (voiceDeparture.ts). */
  const outageEndedAtRef = useRef(-Infinity)
  /** Whether this call has gone through an outage, in which the server's messages were lost. */
  const callHadOutageRef = useRef(false)
  const returnedAtRef = useRef(-Infinity)
  /** The call the server ended during an outage and this client wants to keep. */
  const callToReturnToRef = useRef<string | null>(null)
  const returnTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const reportedParticipantSidRef = useRef<string | null>(null)
  const mediaReconnectedHandlerRef = useRef<() => void>(() => undefined)
  const finalMediaDisconnectHandlerRef = useRef<(isCurrentRoom: boolean, reason?: DisconnectReason) => void>(() => undefined)
  const desiredMicMutedRef = useRef(false)
  const selfMutedRef = useRef(false)
  const selfDeafenedRef = useRef(false)
  const activeInputDeviceIdRef = useRef(getStoredVoiceInputDeviceId())
  const microphoneRebuildGenerationRef = useRef(0)
  const microphoneEndedHandlerRef = useRef<(track: MediaStreamTrack) => void>(() => undefined)

  const [joinedChannelId, setJoinedChannelId] = useState<string | null>(null)
  useEffect(() => {
    setVoiceSessionActive(!!joinedChannelId)
    return () => setVoiceSessionActive(false)
  }, [joinedChannelId])
  const isJoiningRef = useRef(false)
  const [isJoining, setIsJoining] = useState(false)
  // Bumped by every join, leave and unmount so suspended joins can detect they are stale.
  const joinAttemptRef = useRef(0)
  const pendingJoinAbortsRef = useRef(new Set<() => void>())

  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null)
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null)
  const [cameraFacingMode, setCameraFacingMode] = useState<CameraFacingMode>('user')
  const [canSwitchCamera, setCanSwitchCamera] = useState(false)
  const remoteScreenTrackIdsRef = useRef<Set<string>>(new Set())

  const [remoteStreamsVersion, setRemoteStreamsVersion] = useState(0)
  const [remoteScreenTrackIds, setRemoteScreenTrackIds] = useState<Set<string>>(new Set())
  const [watchedRemoteScreenPeerIds, setWatchedRemoteScreenPeerIds] = useState<Set<PeerId>>(() => new Set())
  const [stalledRemoteScreenPeerIds, setStalledRemoteScreenPeerIds] = useState<Set<PeerId>>(() => new Set())
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false)
  const [loweredRemoteVideos, setLoweredRemoteVideos] = useState<Map<string, LoweredVideoCause>>(() => new Map())
  const bumpRemote = () => {
    setRemoteStreamsVersion((v) => v + 1)
    setRemoteScreenTrackIds(new Set(remoteScreenTrackIdsRef.current))
    setHasRemoteVideo([...remoteStreamsRef.current.values()].some((stream) => stream.getVideoTracks().length > 0))
  }
  const setRemoteMicrophonePlaybackMuted = useCallback((muted: boolean) => {
    remoteMicrophonePlaybackMutedRef.current = muted
    setRemoteMicrophoneStreamsPlaybackMuted(remoteStreamsRef.current.values(), muted)
    roomRef.current?.remoteParticipants.forEach((participant) => {
      participant.trackPublications.forEach((publication) => syncMicrophoneDownload(publication, muted))
    })
  }, [])

  const [roomState, setRoomState] = useState('disconnected')
  const [participantCount, setParticipantCount] = useState(0)
  const [lastError, setLastError] = useState<string | null>(null)
  const [microphoneUnavailable, setMicrophoneUnavailable] = useState(false)
  const [lastJoinMs, setLastJoinMs] = useState<number | null>(null)

  const remoteMediaSubscriptionKey = useCallback((peerId: string, kind: RemoteMediaKind) => (
    `${peerId}:${kind}`
  ), [])

  /** Whose stream is shown in a window of its own, which stays in view while the page is hidden. */
  const streamWindowPeerIdRef = useRef<string | null>(null)
  const isRemoteVideoInView = useCallback((peerId: string, kind: RemoteMediaKind | null) => (
    typeof document === 'undefined'
    || document.visibilityState !== 'hidden'
    || (kind === 'screen' && streamWindowPeerIdRef.current === peerId)
  ), [])

  const syncRemotePublicationSubscription = useCallback((publication: RemoteTrackPublication, peerId: string) => {
    const mediaKind = remoteMediaKindForSource(publication.source)
    const appVisible = isRemoteVideoInView(peerId, mediaKind)
    const userHidden = mediaKind
      ? userHiddenRemoteMediaKeysRef.current.has(remoteMediaSubscriptionKey(peerId, mediaKind))
      : false
    const explicitlyWatched = watchedRemoteScreenPeerIdsRef.current.has(peerId)
    const shouldSubscribe = shouldSubscribeRemotePublication(
      publication.source,
      publication.kind,
      appVisible,
      userHidden,
      explicitlyWatched,
    )

    // `isSubscribed` stays false until the media arrives; `isDesired` is what the server was asked.
    if (publication.isDesired !== shouldSubscribe) {
      publication.setSubscribed(shouldSubscribe)
    }
    syncMicrophoneDownload(publication, remoteMicrophonePlaybackMutedRef.current)
  }, [isRemoteVideoInView, remoteMediaSubscriptionKey])

  const retryRemotePublicationSubscription = useCallback((
    publication: RemoteTrackPublication,
    peerId: string,
    delayMs = 500,
  ) => {
    const retryKey = `${peerId}:${publication.trackSid}`
    if (remoteSubscriptionRetryTimersRef.current.has(retryKey)) return
    // Always off first: asking again for a pending subscription changes nothing.
    publication.setSubscribed(false)
    const timer = setTimeout(() => {
      remoteSubscriptionRetryTimersRef.current.delete(retryKey)
      syncRemotePublicationSubscription(publication, peerId)
    }, delayMs)
    remoteSubscriptionRetryTimersRef.current.set(retryKey, timer)
  }, [syncRemotePublicationSubscription])

  const remoteScreenWatchdogRef = useRef<RemoteScreenWatchdog | null>(null)
  useEffect(() => {
    const screenPublications = (peerId: string) => (
      [...roomRef.current?.remoteParticipants.get(peerId)?.trackPublications.values() ?? []]
        .filter((publication) => remoteMediaKindForSource(publication.source) === 'screen')
    )
    const watchdog = createRemoteScreenWatchdog({
      readPicture: (peerId) => {
        const video = screenPublications(peerId).find((publication) => publication.source === Track.Source.ScreenShare)
        const appVisible = isRemoteVideoInView(peerId, 'screen')
        return remoteScreenPicture(video, appVisible && roomRef.current?.state === 'connected')
      },
      renew: (peerId) => {
        screenPublications(peerId)
          // Sound that already plays is left alone.
          .filter((publication) => publication.source === Track.Source.ScreenShare || !publication.track)
          .forEach((publication) => retryRemotePublicationSubscription(publication, peerId))
      },
      onStalledChange: setStalledRemoteScreenPeerIds,
    })
    remoteScreenWatchdogRef.current = watchdog
    return () => {
      watchdog.stopAll()
      if (remoteScreenWatchdogRef.current === watchdog) remoteScreenWatchdogRef.current = null
    }
  }, [isRemoteVideoInView, retryRemotePublicationSubscription])
  useEffect(() => {
    if (!hasRemoteVideo) return
    const recovery = createRemoteVideoRecovery({
      listVideos: () => {
        const room = roomRef.current
        if (room?.state !== 'connected') return []
        return [...room.remoteParticipants.values()].flatMap((participant) => (
          [...participant.videoTrackPublications.values()]
            .filter((publication) => isRemoteVideoInView(participant.identity, remoteMediaKindForSource(publication.source)))
            .map((publication) => toRecoverableVideo(publication, participant))
            .filter((video) => video !== null)
        ))
      },
      isOwnLineWeak: () => isLineWeak(roomRef.current?.localParticipant.connectionQuality ?? ConnectionQuality.Unknown),
      onLoweredChange: setLoweredRemoteVideos,
    })
    return () => recovery.stop()
  }, [hasRemoteVideo, isRemoteVideoInView])
  /** What the media server last heard, whatever this device plays. */
  const isRemoteParticipantSpeaking = useCallback((peerId: string) => (
    roomRef.current?.remoteParticipants.get(peerId)?.isSpeaking === true
  ), [])
  const retryRemoteScreenShare = useCallback((peerId: string) => {
    remoteScreenWatchdogRef.current?.retry(peerId)
  }, [])

  const syncRemoteSubscriptions = useCallback((room: Room) => {
    room.remoteParticipants.forEach((participant) => {
      participant.trackPublications.forEach((publication) => {
        syncRemotePublicationSubscription(publication, participant.identity)
      })
    })
    watchedRemoteScreenPeerIdsRef.current.forEach((peerId) => remoteScreenWatchdogRef.current?.watch(peerId))
  }, [syncRemotePublicationSubscription])

  const clearScreenRepublishTimer = useCallback((peerId: string) => {
    clearTimeout(screenRepublishTimersRef.current.get(peerId))
    screenRepublishTimersRef.current.delete(peerId)
  }, [])
  const forgetWatchedScreen = useCallback((peerId: string) => {
    clearScreenRepublishTimer(peerId)
    remoteScreenWatchdogRef.current?.stop(peerId)
    if (!watchedRemoteScreenPeerIdsRef.current.delete(peerId)) return
    setWatchedRemoteScreenPeerIds(new Set(watchedRemoteScreenPeerIdsRef.current))
  }, [clearScreenRepublishTimer])
  /** The watched share is gone but may come back: it is forgotten only when it does not. */
  const awaitWatchedScreen = useCallback((peerId: string, graceMs: number) => {
    if (!watchedRemoteScreenPeerIdsRef.current.has(peerId)) return
    clearScreenRepublishTimer(peerId)
    remoteScreenWatchdogRef.current?.stop(peerId)
    const giveUp = () => {
      // While this user is reconnecting nobody can be seen coming back.
      if (roomRef.current && roomRef.current.state !== ConnectionState.Connected) {
        screenRepublishTimersRef.current.set(peerId, setTimeout(giveUp, graceMs))
      } else {
        forgetWatchedScreen(peerId)
      }
    }
    screenRepublishTimersRef.current.set(peerId, setTimeout(giveUp, graceMs))
  }, [clearScreenRepublishTimer, forgetWatchedScreen])

  const enlargedCameraPeerIdRef = useRef<string | null>(null)
  /** Tells the channel whose camera this user looks at enlarged, or in fullscreen. */
  const setEnlargedCamera = useCallback((peerId: string | null) => {
    const previous = enlargedCameraPeerIdRef.current
    if (previous === peerId) return
    enlargedCameraPeerIdRef.current = peerId
    if (previous) send('SetCameraWatching', { publisher_user_id: previous, watching: false })
    if (peerId) send('SetCameraWatching', { publisher_user_id: peerId, watching: true })
  }, [send])

  const setRemoteMediaSubscribed = useCallback((
    peerId: string,
    kind: RemoteMediaKind,
    subscribed: boolean,
  ) => {
    const key = remoteMediaSubscriptionKey(peerId, kind)
    if (kind === 'screen') {
      if (subscribed) {
        watchedRemoteScreenPeerIdsRef.current.add(peerId)
        setWatchedRemoteScreenPeerIds(new Set(watchedRemoteScreenPeerIdsRef.current))
      } else {
        forgetWatchedScreen(peerId)
      }
      userHiddenRemoteMediaKeysRef.current.delete(key)
      send('SetScreenShareWatching', {
        publisher_user_id: peerId,
        watching: subscribed,
      })
    } else if (subscribed) {
      userHiddenRemoteMediaKeysRef.current.delete(key)
    } else {
      userHiddenRemoteMediaKeysRef.current.add(key)
    }

    const participant = roomRef.current?.remoteParticipants.get(peerId)
    participant?.trackPublications.forEach((publication) => {
      if (remoteMediaKindForSource(publication.source) !== kind) return

      if (!subscribed) {
        if (publication.isDesired) publication.setSubscribed(false)
        return
      }

      const appVisible = isRemoteVideoInView(peerId, kind)
      const shouldSubscribe = shouldSubscribeRemotePublication(
        publication.source,
        publication.kind,
        appVisible,
        false,
        kind !== 'screen' || watchedRemoteScreenPeerIdsRef.current.has(peerId),
      )
      if (shouldSubscribe && !publication.isDesired) {
        publication.setSubscribed(true)
      }
    })
    if (kind === 'screen' && subscribed) remoteScreenWatchdogRef.current?.watch(peerId)
  }, [forgetWatchedScreen, isRemoteVideoInView, remoteMediaSubscriptionKey, send])

  /** Keeps the video of this stream while the page is hidden; null: of none. */
  const setStreamWindowPeerId = useCallback((peerId: string | null) => {
    streamWindowPeerIdRef.current = peerId
    if (roomRef.current) syncRemoteSubscriptions(roomRef.current)
  }, [syncRemoteSubscriptions])

  useEffect(() => {
    const handleVisibilityChange = () => {
      const room = roomRef.current
      if (room) syncRemoteSubscriptions(room)
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [syncRemoteSubscriptions])

  const remoteStreams = useMemo(() => {
    void remoteStreamsVersion
    return new Map(remoteStreamsRef.current)
  }, [remoteStreamsVersion])

  const {
    getAudioContext,
    playVoiceCue,
    disconnectAudioContext,
    buildMicSendTrack,
    updateMicProcessingSettings,
    setMicProcessingPaused,
    destroyRnnoise,
  } = useAudioEngine()

  // The page's one AudioContext runs for the whole call, joining included, and is suspended
  // shortly after it ends (sharedAudioContext.ts).
  const callHoldsAudio = !!joinedChannelId || isJoining
  useEffect(() => {
    if (!callHoldsAudio) return
    return holdSharedAudioContext().release
  }, [callHoldsAudio])
  const { applyLocalMicSettings, applyScreenShareTrackProfile, getMicrophoneStream, getCameraStream, getScreenStream, getScreenShareEncoding, getInputVolumeFactor, cleanupLocalMedia } = useLocalMedia()

  const updateRoomStats = useCallback(() => {
    const room = roomRef.current
    if (!room) {
      setRoomState('disconnected')
      setParticipantCount(0)
      updateVoiceDiagnostics({
        livekit: {
          roomState: 'disconnected',
          participants: 0,
          remoteStreams: 0,
          microphonePublished: false,
        },
      })
      return
    }
    const nextRoomState = String(room.state)
    const nextParticipantCount = getLiveKitParticipantCount(nextRoomState, room.remoteParticipants.size)
    setRoomState(nextRoomState)
    setParticipantCount(nextParticipantCount)
    updateVoiceDiagnostics({
      livekit: {
        roomState: nextRoomState,
        participants: nextParticipantCount,
        remoteStreams: remoteStreamsRef.current.size,
      },
    })
  }, [])

  const setLocalMicMuted = useCallback(async (muted: boolean) => {
    const control = userId ? useAppStore.getState().voiceControls[userId] : null
    const effectiveMuted = muted || !!control?.serverMuted || !!control?.serverDeafened
    desiredMicMutedRef.current = effectiveMuted
    const track = localAudioTrackRef.current
    const publishedMediaTrack = track?.mediaStreamTrack
    const rawTrack = rawMicTrackRef.current

    setMicProcessingPaused(effectiveMuted)
    if (effectiveMuted) {
      try {
        if (track) await track.mute()
      } catch {
        // ignore and continue hard mute via track.enabled
      }
      if (publishedMediaTrack) publishedMediaTrack.enabled = false
      if (rawTrack) rawTrack.enabled = false
      return
    }

    if (publishedMediaTrack) publishedMediaTrack.enabled = true
    if (rawTrack) rawTrack.enabled = true
    try {
      if (track) await track.unmute()
    } catch {
      // ignore; media track has already been re-enabled
    }
  }, [setMicProcessingPaused, userId])

  const { voiceMode, startLocalSpeakingMonitor, stopLocalSpeakingMonitor } = useVoiceActivity({
    userId,
    joinedChannelId,
    localStream,
    getAudioContext,
    setLocalMicMuted,
  })

  // Ping and connection statistics are sampled by <VoiceNetworkProbe> in the call bar, so their
  // updates do not redraw the call bar and the stage (voiceNetworkStore.ts).
  const networkProbe = useMemo<VoiceNetworkProbeProps>(() => ({
    joinedChannelId,
    isConnected,
    roomRef,
    roomState,
    remoteStreamsVersion,
    send,
    subscribe,
  }), [isConnected, joinedChannelId, remoteStreamsVersion, roomState, send, subscribe])

  const refreshLocalStreams = useCallback(() => {
    const room = roomRef.current
    if (!room) return

    const audioPub = room.localParticipant.getTrackPublication(Track.Source.Microphone)
    const audioTrack = audioPub?.track
    if (audioTrack && audioTrack.kind === Track.Kind.Audio) {
      const stream = new MediaStream([audioTrack.mediaStreamTrack])
      setLocalStream(stream)
      localAudioTrackRef.current = audioTrack as LocalAudioTrack
      audioTrack.mediaStreamTrack.enabled = !desiredMicMutedRef.current
    } else {
      setLocalStream(null)
      localAudioTrackRef.current = null
    }

    const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera)
    const camTrack = camPub?.track
    if (camTrack && camTrack.kind === Track.Kind.Video) {
      localCameraTrackRef.current = camTrack.mediaStreamTrack
      setCameraStream(new MediaStream([camTrack.mediaStreamTrack]))
    } else {
      localCameraTrackRef.current = null
      setCameraStream(null)
    }

    const screenPub = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)
    const screenTrack = screenPub?.track
    if (screenTrack && screenTrack.kind === Track.Kind.Video) {
      setScreenStream(new MediaStream([screenTrack.mediaStreamTrack]))
    } else {
      setScreenStream(null)
    }
  }, [])

  const publishModeratedMicrophone = useCallback(async (options?: { rethrow?: boolean }) => {
    // A listener's microphone is captured only when they turn it on (enableMicrophone).
    if (listenOnlyRef.current && !options?.rethrow) return
    const room = roomRef.current
    if (!room || !joinedChannelIdRef.current || !userId || micPublishInFlightRef.current) return
    const control = useAppStore.getState().voiceControls[userId]
    if (control?.serverMuted || control?.serverDeafened || !room.localParticipant.permissions?.canPublish) return
    if (room.localParticipant.getTrackPublication(Track.Source.Microphone)) return
    // LiveKit is about to publish it again by itself; `Reconnected` asks once more.
    if (room.state !== ConnectionState.Connected) return

    micPublishInFlightRef.current = true
    try {
      let track = unpublishedMicTrackRef.current
      if (!track || track.readyState !== 'live') {
        const raw = rawMicTrackRef.current
        const source = raw?.readyState === 'live'
          ? new MediaStream([raw])
          : await getMicrophoneStream(true)
        gateCancelRef.current?.()
        const built = await buildMicSendTrack(
          source,
          getInputVolumeFactor(),
          desiredMicMutedRef.current,
          rawMicTrackRef,
          inputGainNodeRef,
          localStorage.getItem('voxpery-settings-noise-suppression') !== '0',
        )
        gateCancelRef.current = built.cancelGate
        vadStreamRef.current = built.vadStream
        track = built.track
        unpublishedMicTrackRef.current = track
      }
      if (roomRef.current !== room || !joinedChannelIdRef.current) return
      track.enabled = !desiredMicMutedRef.current
      if (rawMicTrackRef.current) rawMicTrackRef.current.enabled = !desiredMicMutedRef.current
      const publication = await room.localParticipant.publishTrack(track, getMicrophonePublishOptions())
      localAudioTrackRef.current = publication.track as LocalAudioTrack
      refreshLocalStreams()
      startLocalSpeakingMonitor(vadStreamRef.current)
      await setLocalMicMuted(desiredMicMutedRef.current)
    } catch (error) {
      if (options?.rethrow) throw error
      console.warn('[useLiveKitVoice] Could not restore microphone after server unmute', error)
    } finally {
      micPublishInFlightRef.current = false
    }
  }, [buildMicSendTrack, getInputVolumeFactor, getMicrophoneStream, refreshLocalStreams, setLocalMicMuted, startLocalSpeakingMonitor, userId])

  useEffect(() => useAppStore.subscribe((state, previous) => {
    if (!userId) return
    const current = state.voiceControls[userId]
    const before = previous.voiceControls[userId]
    if ((current?.serverMuted || current?.serverDeafened)
      && (current.serverMuted !== before?.serverMuted || current.serverDeafened !== before?.serverDeafened)) {
      void setLocalMicMuted(true)
      if (unpublishedMicTrackRef.current) unpublishedMicTrackRef.current.enabled = false
      return
    }
    if (before && (before.serverMuted || before.serverDeafened) && !current?.serverMuted && !current?.serverDeafened) {
      void setLocalMicMuted(selfMutedRef.current || selfDeafenedRef.current)
      void publishModeratedMicrophone()
    }
  }), [publishModeratedMicrophone, setLocalMicMuted, userId])

  const refreshCameraSwitchAvailability = useCallback(async () => {
    try {
      const devices = await Room.getLocalDevices('videoinput', false)
      setCanSwitchCamera(devices.filter((device) => device.deviceId).length > 1)
    } catch {
      setCanSwitchCamera(false)
    }
  }, [])

  const microphoneRebuildErrorRef = useRef<string | null>(null)
  const rebuildPublishedMicrophoneTrack = useCallback(async (options?: { forceNewDeviceStream?: boolean }): Promise<boolean> => {
    const room = roomRef.current
    const publishedTrack = localAudioTrackRef.current
    if (!room || !publishedTrack) return true
    const channelId = joinedChannelIdRef.current
    const generation = ++microphoneRebuildGenerationRef.current
    const isCurrent = () => roomRef.current === room
      && joinedChannelIdRef.current === channelId
      && localAudioTrackRef.current === publishedTrack
      && microphoneRebuildGenerationRef.current === generation

    const forceNewDeviceStream = options?.forceNewDeviceStream ?? false
    const previousTrack = publishedTrack
    const previousGateCancel = gateCancelRef.current
    const previousRawTrack = rawMicTrackRef.current
    const previousInputGainNode = inputGainNodeRef.current
    const nextRawTrackRef = { current: previousRawTrack }
    const nextInputGainNodeRef = { current: previousInputGainNode }
    let sourceStream: MediaStream | null = null
    let ownsSourceStream = false
    let nextTrack: MediaStreamTrack | null = null
    let nextGateCancel: (() => void) | null = null
    let trackReplaced = false

    try {
      if (!forceNewDeviceStream && previousRawTrack && previousRawTrack.readyState === 'live') {
        sourceStream = new MediaStream([previousRawTrack])
      } else {
        sourceStream = await getMicrophoneStream(true)
        ownsSourceStream = true
      }

      if (!isCurrent()) throw new Error('Voice session changed during microphone recovery')
      const sourceRawTrack = sourceStream.getAudioTracks()[0] ?? null
      await applyLocalMicSettings(sourceRawTrack)
      if (!isCurrent()) throw new Error('Voice session changed during microphone recovery')
      const noiseSuppressionEnabled = localStorage.getItem('voxpery-settings-noise-suppression') !== '0'
      const built = await buildMicSendTrack(
        sourceStream,
        getInputVolumeFactor(),
        desiredMicMutedRef.current,
        nextRawTrackRef,
        nextInputGainNodeRef,
        noiseSuppressionEnabled,
        isCurrent,
      )
      nextTrack = built.track
      nextGateCancel = built.cancelGate
      if (!isCurrent()) throw new Error('Voice session changed during microphone recovery')
      const nextRawTrack = nextRawTrackRef.current
      if (nextRawTrack) {
        nextRawTrack.onended = () => microphoneEndedHandlerRef.current(nextRawTrack)
      }

      // Keep replacement capture silent until the current moderation state is reapplied.
      nextTrack.enabled = false
      if (nextRawTrack) nextRawTrack.enabled = false
      await previousTrack.replaceTrack(nextTrack)
      trackReplaced = true
      if (!isCurrent()) throw new Error('Voice session changed during microphone recovery')
      previousGateCancel?.()
      rawMicTrackRef.current = nextRawTrack
      inputGainNodeRef.current = nextInputGainNodeRef.current
      gateCancelRef.current = nextGateCancel
      localAudioTrackRef.current = previousTrack
      vadStreamRef.current = built.vadStream

      if (forceNewDeviceStream) {
        activeInputDeviceIdRef.current = getStoredVoiceInputDeviceId()
        if (previousRawTrack && previousRawTrack !== rawMicTrackRef.current) {
          previousRawTrack.onended = null
          previousRawTrack.stop()
        }
      }

      refreshLocalStreams()
      startLocalSpeakingMonitor(vadStreamRef.current)
      await setLocalMicMuted(desiredMicMutedRef.current)
      const previousError = microphoneRebuildErrorRef.current
      if (previousError) {
        microphoneRebuildErrorRef.current = null
        setLastError((current) => current === previousError ? null : current)
      }
      return true
    } catch (error) {
      nextGateCancel?.()
      if (nextTrack && (!trackReplaced || !isCurrent())) {
        try {
          nextTrack.stop()
        } catch {
          // ignore
        }
      }
      if (ownsSourceStream) {
        sourceStream?.getTracks().forEach((track) => {
          track.onended = null
          track.stop()
        })
      }
      if (isCurrent()) {
        rawMicTrackRef.current = previousRawTrack
        inputGainNodeRef.current = previousInputGainNode
        gateCancelRef.current = previousGateCancel ?? null
        const message = error instanceof Error ? error.message : t('Could not rebuild microphone pipeline')
        microphoneRebuildErrorRef.current = message
        setLastError(message)
      }
      return false
    }
  }, [applyLocalMicSettings, buildMicSendTrack, getInputVolumeFactor, getMicrophoneStream, refreshLocalStreams, setLocalMicMuted, startLocalSpeakingMonitor])

  // A phone browser can suspend Web Audio while Voxpery is in the background, which silences the
  // processed microphone track although the microphone keeps running: while hidden the phone
  // publishes the microphone as captured, and the processed track returns in the foreground.
  useEffect(() => {
    const onVisibilityChange = () => {
      const hidden = document.visibilityState === 'hidden'
      if (!mobileOptimizedVoice) return
      const published = localAudioTrackRef.current
      if (!joinedChannelIdRef.current || !published) {
        backgroundMicSwitch.reset()
        return
      }
      if (hidden) {
        const raw = rawMicTrackRef.current
        if (!raw || !inputGainNodeRef.current) return
        void backgroundMicSwitch.publishCaptured(published, raw).then((switched) => {
          if (switched) refreshLocalStreams()
        }).catch(() => undefined)
        return
      }
      void backgroundMicSwitch.restoreProcessed(published, desiredMicMutedRef.current).then((result) => {
        if (result === 'restored') refreshLocalStreams()
        else if (result === 'rebuild') void rebuildPublishedMicrophoneTrack()
      }).catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [backgroundMicSwitch, mobileOptimizedVoice, rebuildPublishedMicrophoneTrack, refreshLocalStreams])

  // The desktop app keeps the call it is in fresh, so that after being killed it can tell a call
  // it just dropped from an old one.
  useEffect(() => {
    if (!joinedChannelId || !userId || !isTauri()) return
    const beat = window.setInterval(() => {
      const channelId = joinedChannelIdRef.current
      if (channelId) rememberVoiceCall(userId, channelId)
    }, VOICE_CALL_BEAT_MS)
    return () => window.clearInterval(beat)
  }, [joinedChannelId, userId])

  // A desktop app killed in a call left the user in the channel; its first connection after the
  // start ends that call, unless the app is in a call again by then.
  const abandonedCallCheckedRef = useRef(false)
  useEffect(() => {
    if (!isConnected || !userId || abandonedCallCheckedRef.current || !isTauri()) return
    abandonedCallCheckedRef.current = true
    if (joinedChannelIdRef.current) return
    if (takeAbandonedVoiceCall(userId)) send('LeaveVoice', null)
  }, [isConnected, send, userId])

  const switchMicrophoneDevice = useCallback(async () => {
    await rebuildPublishedMicrophoneTrack({ forceNewDeviceStream: true })
  }, [rebuildPublishedMicrophoneTrack])

  const recoverMicrophoneCapture = useMicrophoneRecovery({
    joinedChannelId,
    canCapture: useCallback(() => !mobileOptimizedVoice || document.visibilityState === 'visible', [mobileOptimizedVoice]),
    isInCall: useCallback(() => !!joinedChannelIdRef.current, []),
    getMicrophone: useCallback(() => rawMicTrackRef.current, []),
    recapture: useCallback(() => rebuildPublishedMicrophoneTrack({ forceNewDeviceStream: true }), [rebuildPublishedMicrophoneTrack]),
  })

  const getRecoverySession = useCallback(() => {
    const room = roomRef.current
    if (!room || room.state !== 'connected' || !joinedChannelIdRef.current) return null
    return { identity: room, microphone: rawMicTrackRef.current }
  }, [])
  const audioRecoveryErrorRef = useRef<string | null>(null)
  const resumeVoiceAudio = useCallback(async () => {
    const room = roomRef.current
    await resumeVoiceAudioContext(getAudioContext())
    if (roomRef.current !== room) return
    const previousError = audioRecoveryErrorRef.current
    if (previousError) {
      setLastError((current) => current === previousError ? null : current)
      audioRecoveryErrorRef.current = null
    }
  }, [getAudioContext])
  const reportRecoveryError = useCallback((error: unknown) => {
    const message = error instanceof Error ? error.message : t('Could not resume voice audio')
    audioRecoveryErrorRef.current = message
    setLastError(message)
  }, [])
  const recoverForegroundVoice = useVoiceForegroundRecovery({
    getSession: getRecoverySession,
    resumeAudio: resumeVoiceAudio,
    recoverMicrophone: recoverMicrophoneCapture,
    onError: reportRecoveryError,
  })

  useEffect(() => {
    microphoneEndedHandlerRef.current = (endedTrack) => {
      if (!shouldRecoverMicrophoneTrack(
        endedTrack,
        rawMicTrackRef.current,
        joinedChannelIdRef.current,
      )) return
      void recoverMicrophoneCapture()
    }
  }, [recoverMicrophoneCapture])

  const cancelRemoteScreenStopCue = useCallback((peerId: PeerId) => {
    const timer = remoteScreenStopCueTimersRef.current.get(peerId)
    if (timer) clearTimeout(timer)
    remoteScreenStopCueTimersRef.current.delete(peerId)
  }, [])

  const closePeer = useCallback((peerId: PeerId, options?: { preserveMediaCue?: boolean }) => {
    if (!options?.preserveMediaCue) {
      cancelRemoteScreenStopCue(peerId)
      clearRemoteMediaStartCue(remoteMediaStartCueKeysRef.current, peerId)
    }
    remoteMonitorCleanupsRef.current.get(peerId)?.()
    remoteMonitorCleanupsRef.current.delete(peerId)
    const current = remoteStreamsRef.current.get(peerId)
    if (current) {
      remoteStreamsRef.current.delete(peerId)
      bumpRemote()
    }
    const store = useAppStore.getState()
    store.setVoiceSpeaking(
      store.voiceSpeakingUserIds.filter((id) => id !== peerId),
      store.voiceLocalSpeaking
    )
    const existingControl = store.voiceControls[peerId]
    store.setVoiceCamera(peerId, false)
    if (existingControl) {
      store.setVoiceControl(peerId, !!existingControl.muted, !!existingControl.deafened, false)
    }
  }, [cancelRemoteScreenStopCue])

  const restartRemoteSpeakingMonitor = useCallback((peerId: PeerId, stream: MediaStream) => {
    remoteMonitorCleanupsRef.current.get(peerId)?.()
    remoteMonitorCleanupsRef.current.delete(peerId)
    const voiceTracks = getRemoteMicrophoneAudioTracks(stream)
      .filter((track) => track.readyState === 'live')
    if (voiceTracks.length === 0) return
    const voiceOnlyStream = new MediaStream(voiceTracks)
    const cleanup = startRemoteSpeakingMonitor(voiceOnlyStream, (speaking) => {
      const store = useAppStore.getState()
      const next = new Set(store.voiceSpeakingUserIds)
      if (speaking) next.add(peerId)
      else next.delete(peerId)
      store.setVoiceSpeaking(Array.from(next), store.voiceLocalSpeaking)
    })
    remoteMonitorCleanupsRef.current.set(peerId, cleanup)
  }, [])

  const removeRemoteTrack = useCallback((peerId: PeerId, trackId: string) => {
    const stream = remoteStreamsRef.current.get(peerId)
    if (!stream) return
    const existing = stream.getTracks().find((track) => track.id === trackId)
    if (!existing) return
    stream.removeTrack(existing)
    remoteScreenTrackIdsRef.current.delete(existing.id)
    if (stream.getTracks().length === 0) {
      closePeer(peerId, { preserveMediaCue: true })
      return
    }
    if (existing.kind === 'audio') restartRemoteSpeakingMonitor(peerId, stream)
    bumpRemote()
  }, [closePeer, restartRemoteSpeakingMonitor])

  const syncParticipantMediaState = useCallback((participant: RemoteParticipant) => {
    let hasCamera = false
    let hasScreenShare = false

    participant.trackPublications.forEach((pub) => {
      if (pub.isMuted) return
      if (pub.source === Track.Source.Camera) hasCamera = true
      if (pub.source === Track.Source.ScreenShare) hasScreenShare = true
    })

    const store = useAppStore.getState()
    const current = store.voiceControls[participant.identity]
    store.setVoiceCamera(participant.identity, hasCamera)
    store.setVoiceControl(participant.identity, !!current?.muted, !!current?.deafened, hasScreenShare)
  }, [])

  const rememberExistingRemoteMedia = useCallback((participant: RemoteParticipant) => {
    participant.trackPublications.forEach((publication) => {
      if (publication.source === Track.Source.ScreenShare) {
        remoteMediaStartCueKeysRef.current.add(remoteMediaStartCueKey(participant.identity, 'screen'))
      }
    })
  }, [])

  const playRemoteMediaStartCue = useCallback((participant: RemoteParticipant, kind: RemoteMediaStartCueKind) => {
    const cue = remoteMediaVoiceCue(kind, 'start')
    if (!cue) return
    cancelRemoteScreenStopCue(participant.identity)
    const shouldPlay = shouldPlayRemoteMediaStartCue(
      remoteMediaStartCueKeysRef.current,
      participant.identity,
      kind,
      remoteMediaStartCueReadyRef.current,
    )
    if (!shouldPlay) return
    playVoiceCue(cue)
  }, [cancelRemoteScreenStopCue, playVoiceCue])

  const scheduleRemoteMediaStopCue = useCallback((participant: RemoteParticipant, kind: RemoteMediaStartCueKind) => {
    const cue = remoteMediaVoiceCue(kind, 'stop')
    if (!cue) return
    const shouldPlay = shouldPlayRemoteMediaStopCue(
      remoteMediaStartCueKeysRef.current,
      participant.identity,
      kind,
      remoteMediaStartCueReadyRef.current,
    )
    if (!shouldPlay) return

    cancelRemoteScreenStopCue(participant.identity)
    const timer = setTimeout(() => {
      remoteScreenStopCueTimersRef.current.delete(participant.identity)
      playVoiceCue(cue)
    }, 0)
    remoteScreenStopCueTimersRef.current.set(participant.identity, timer)
  }, [cancelRemoteScreenStopCue, playVoiceCue])

  const joinVoiceAttempt = useCallback(async (
    channelId: string,
    options?: {
      preflightStream?: MediaStream
      /** Join without capturing a microphone: the user listens and appears muted. */
      listenOnly?: boolean
      willRetryConnectionFailure?: boolean
      onStage?: (stage: VoiceJoinStage | null) => void
    },
  ) => {
    // A native permission prompt can outlive the render that started the join.
    const currentSocket = useSocketStore.getState()
    if (!currentSocket.isConnected) {
      currentSocket.resumeConnection()
      const error = new Error('WebSocket is not connected')
      throw error
    }
    if (!userId) throw new Error('Not authenticated')
    if (joinedChannelIdRef.current === channelId) return
    if (isJoiningRef.current) {
      console.warn('[useLiveKitVoice] Already joining a channel, ignoring request.')
      return
    }

    setLastError(null)
    const listenOnly = !!options?.listenOnly && !options?.preflightStream
    listenOnlyRef.current = listenOnly
    setMicrophoneUnavailable(listenOnly)
    if (listenOnly) selfMutedRef.current = true
    desiredMicMutedRef.current = selfMutedRef.current || selfDeafenedRef.current
    finalMediaDisconnectReconciledRef.current = false
    isJoiningRef.current = true
    setIsJoining(true)
    const attempt = ++joinAttemptRef.current
    const ensureCurrentJoin = () => {
      if (joinAttemptRef.current !== attempt) throw new VoiceJoinCancelledError('Voice join was cancelled')
    }
    let attemptRoom: Room | null = null
    let attemptCancelGate: (() => void) | null = null
    reportObservabilityEvent('voice_join_started')
    let preflightStream: MediaStream | null = options?.preflightStream ?? null
    const joinTiming = createVoiceJoinTiming(preflightStream, (stage) => {
      // A cancelled attempt that finishes late must not overwrite a newer join's progress.
      if (joinAttemptRef.current !== attempt) return
      useAppStore.getState().setVoiceJoinStage(stage)
      options?.onStage?.(stage)
    })
    let micPublished = false

    try {
      if (!isBrowserSupported()) throw new Error('WebRTC voice is not supported by this app runtime.')
      if (!preflightStream && !listenOnly) {
        preflightStream = await getMicrophoneStream()
      }
      ensureCurrentJoin()
      activeInputDeviceIdRef.current = getStoredVoiceInputDeviceId()
      joinTiming.mark('microphoneMs')

      const rawMicTrack = preflightStream?.getAudioTracks()[0] ?? null
      if (!rawMicTrack && !listenOnly) throw new Error('No microphone track available')

      // The token and TURN requests do not depend on the microphone pipeline, so they run while
      // it is built instead of one after the other. They start only once the microphone is
      // granted, so a slow permission prompt cannot outlive the token.
      const tokenRequest = webrtcApi.getLivekitToken(channelId, token ?? null)
      tokenRequest.catch(() => {
        // Awaited below; this only keeps an attempt that stops earlier from leaving it unhandled.
      })
      const turnRequest = useFeatureStore.getState().features?.turn_enabled
        ? webrtcApi.getTurnCredentials(token ?? null).catch(() => null)
        : Promise.resolve(null)

      const audioContext = getAudioContext()
      await resumeVoiceAudioContext(audioContext)
      ensureCurrentJoin()

      const noiseSuppressionEnabled = localStorage.getItem('voxpery-settings-noise-suppression') !== '0'

      // Keep browser constraints in sync with the user's setting. RNNoise still
      // runs when enabled, and browser NS acts as a reliable fallback layer.
      if (rawMicTrack) await applyLocalMicSettings(rawMicTrack)
      ensureCurrentJoin()

      // Build one processed publication source for desktop browsers and webviews.
      gateCancelRef.current?.()
      gateCancelRef.current = null
      // A listener joins with nothing to publish; enableMicrophone builds the pipeline later.
      const built = preflightStream && rawMicTrack
        ? await buildMicSendTrack(
          preflightStream,
          getInputVolumeFactor(),
          desiredMicMutedRef.current,
          rawMicTrackRef,
          inputGainNodeRef,
          noiseSuppressionEnabled,
          // A pipeline that finishes after this attempt ended releases itself instead of taking over.
          () => joinAttemptRef.current === attempt,
        )
        : null
      const publishTrack = built?.track ?? null
      const vadStream = built?.vadStream ?? null
      const microphoneSource = built?.source
      attemptCancelGate = built?.cancelGate ?? null
      ensureCurrentJoin()
      gateCancelRef.current = built?.cancelGate ?? null
      const activeRawMicTrack = rawMicTrackRef.current
      if (activeRawMicTrack) {
        activeRawMicTrack.onended = () => microphoneEndedHandlerRef.current(activeRawMicTrack)
      }

      // Keep vadStream ref so we can pass it to the speaking monitor after room connect
      vadStreamRef.current = vadStream

      joinTiming.mark('processingMs')
      const { ws_url, token: lkToken, server_muted, server_deafened } = await tokenRequest
      rememberLivekitUrl(ws_url)
      ensureCurrentJoin()
      joinTiming.mark('tokenMs')
      const joinControl = voiceJoinModeration(selfMutedRef.current, selfDeafenedRef.current, !!server_muted, !!server_deafened)
      const publishAllowed = joinControl.canPublishMicrophone
      if (!publishAllowed) await setLocalMicMuted(true)
      ensureCurrentJoin()
      useAppStore.getState().setVoiceControl(userId, joinControl.muted, joinControl.deafened, false, !!server_muted, !!server_deafened)

      preferH264HighProfile()
      const room = new Room({
        adaptiveStream: {
          pixelDensity: VIEWER_PIXEL_DENSITY,
          pauseVideoInBackground: true,
        },
        dynacast: true,
        publishDefaults: {
          audioPreset: MICROPHONE_AUDIO_PRESET,
          dtx: true,
          red: true,
          forceStereo: false,
          screenShareEncoding: getScreenShareEncoding(),
          videoEncoding: { maxBitrate: 3_000_000, maxFramerate: 30 },
        },
      })
      updateVoiceDiagnostics({
        livekit: {
          roomState: 'connecting',
          adaptiveStream: true,
          dynacast: true,
          microphonePublished: false,
          microphoneSource,
        },
      })
      roomRef.current = room
      attemptRoom = room
      participantCueCleanupRef.current?.()
      const cueParticipantIds = new Set<string>()
      const pendingLeaveCueTimers = new Map<string, ReturnType<typeof setTimeout>>()
      let participantCuesReady = false
      let participantCueGeneration = 0
      const clearPendingLeaveCue = (identity: string) => {
        const timer = pendingLeaveCueTimers.get(identity)
        if (timer !== undefined) clearTimeout(timer)
        pendingLeaveCueTimers.delete(identity)
      }
      const clearPendingLeaveCues = () => {
        pendingLeaveCueTimers.forEach(clearTimeout)
        pendingLeaveCueTimers.clear()
      }
      const suspendParticipantCues = () => {
        participantCuesReady = false
        participantCueGeneration++
        clearPendingLeaveCues()
      }
      const hydrateParticipantCues = () => {
        participantCueGeneration++
        clearPendingLeaveCues()
        cueParticipantIds.clear()
        room.remoteParticipants.forEach((participant) => cueParticipantIds.add(participant.identity))
        participantCuesReady = true
      }
      // The server's voice state is the authority on who is in the channel. When it reports a
      // departure (an explicit leave, a closed tab), the leave cue plays at once instead of after
      // LiveKit notices; LiveKit's own disconnect then finds the cue already played. A return
      // the server reports while LiveKit kept the connection replays the join cue.
      const unsubscribeServerVoiceCues = useAppStore.subscribe((state, previous) => {
        if (state.voiceStates === previous.voiceStates || applyingLiveKitPresence) return
        if (roomRef.current !== room || !participantCuesReady || room.state !== 'connected') return
        const localIdentity = room.localParticipant.identity
        for (const identity of new Set([...Object.keys(previous.voiceStates), ...Object.keys(state.voiceStates)])) {
          if (identity === localIdentity) continue
          const wasHere = previous.voiceStates[identity] === channelId
          const isHere = state.voiceStates[identity] === channelId
          if (wasHere && !isHere) {
            clearPendingLeaveCue(identity)
            if (cueParticipantIds.delete(identity)) playVoiceCue('leave')
          } else if (!wasHere && isHere && room.remoteParticipants.has(identity) && !cueParticipantIds.has(identity)) {
            cueParticipantIds.add(identity)
            playVoiceCue('join')
          }
        }
      })
      participantCueCleanupRef.current = () => {
        unsubscribeServerVoiceCues()
        suspendParticipantCues()
        cueParticipantIds.clear()
      }
      const queueParticipantCue = (identity: string, present: boolean, disconnectReason?: DisconnectReason) => {
        const generation = participantCueGeneration
        // The SDK tears down peers before emitting Reconnecting. Wait until that
        // synchronous event batch finishes, then reject snapshots and stale rooms.
        queueMicrotask(() => {
          if (roomRef.current !== room || !participantCuesReady
            || generation !== participantCueGeneration || room.state !== 'connected') return
          if (present) {
            clearPendingLeaveCue(identity)
            if (!cueParticipantIds.has(identity)) {
              cueParticipantIds.add(identity)
              playVoiceCue('join')
            }
            return
          }
          if (!cueParticipantIds.has(identity) || pendingLeaveCueTimers.has(identity)) return
          if (disconnectReason === DisconnectReason.CLIENT_INITIATED
            || disconnectReason === DisconnectReason.PARTICIPANT_REMOVED) {
            cueParticipantIds.delete(identity)
            playVoiceCue('leave')
            return
          }
          const timer = setTimeout(() => {
            pendingLeaveCueTimers.delete(identity)
            if (roomRef.current !== room || !participantCuesReady
              || generation !== participantCueGeneration || room.state !== 'connected'
              || room.remoteParticipants.has(identity)) return
            if (cueParticipantIds.delete(identity)) playVoiceCue('leave')
          }, REMOTE_PARTICIPANT_LEAVE_GRACE_MS)
          pendingLeaveCueTimers.set(identity, timer)
        })
      }
      remoteMediaStartCueKeysRef.current.clear()
      remoteMediaStartCueReadyRef.current = false
      remoteScreenStopCueTimersRef.current.forEach(clearTimeout)
      remoteScreenStopCueTimersRef.current.clear()

      // ICE servers come from LiveKit's join response. Setting them here replaces that list, so
      // it is done only when this server runs its own TURN, and never with third-party STUN.
      let iceServers: RTCIceServer[] | undefined
      // Without TURN credentials, LiveKit's own ICE servers are used.
      const turnCreds = await turnRequest
      if (turnCreds?.urls && turnCreds.urls.length > 0) {
        iceServers = [{
          urls: turnCreds.urls,
          username: turnCreds.username,
          credential: turnCreds.credential,
        }]
      }
      joinTiming.mark('turnMs')
      ensureCurrentJoin()

      const handleRemoteTrackMuteChanged = createRemoteTrackMuteChangeHandler({
        isLocalParticipant: (participant) => participant === room.localParticipant,
        isMicrophonePlaybackMuted: () => remoteMicrophonePlaybackMutedRef.current,
        onRemotePublicationChanged: (participant) => {
          syncParticipantMediaState(participant)
          bumpRemote()
        },
      })

      room.on(RoomEvent.TrackPublished, (publication, participant) => {
        if (publication.source === Track.Source.ScreenShare) {
          playRemoteMediaStartCue(participant, 'screen')
        }
        syncRemotePublicationSubscription(publication, participant.identity)
        if (publication.source === Track.Source.ScreenShare && watchedRemoteScreenPeerIdsRef.current.has(participant.identity)) {
          clearScreenRepublishTimer(participant.identity)
          remoteScreenWatchdogRef.current?.stop(participant.identity)
          remoteScreenWatchdogRef.current?.watch(participant.identity)
        }
        syncParticipantMediaState(participant)
      })

      // After a longer outage LiveKit takes the local tracks out of the room and publishes the
      // same ones again by itself, which looks like the end of each track first.
      const unpublishedLocalTracks = new WeakSet<object>()
      room
        .on(RoomEvent.ParticipantPermissionsChanged, () => {
          void publishModeratedMicrophone()
        })
        .on(RoomEvent.LocalTrackPublished, (publication) => {
          if (roomRef.current !== room || !publication.track || !unpublishedLocalTracks.delete(publication.track)) return
          refreshLocalStreams()
          if (publication.source !== Track.Source.Microphone) return
          startLocalSpeakingMonitor(vadStreamRef.current)
          void setLocalMicMuted(desiredMicMutedRef.current)
        })
        .on(RoomEvent.LocalTrackUnpublished, (publication) => {
          if (publication.track) unpublishedLocalTracks.add(publication.track)
          if (roomRef.current !== room || publication.source !== Track.Source.Microphone) return
          const track = publication.track?.mediaStreamTrack
          if (track?.readyState === 'live') unpublishedMicTrackRef.current = track
          localAudioTrackRef.current = null
          if (rawMicTrackRef.current) rawMicTrackRef.current.enabled = false
          stopLocalSpeakingMonitor()
          refreshLocalStreams()
        })
        .on(RoomEvent.TrackSubscribed, (track, pub, participant) => {
          const peerId = participant.identity

          const combined = remoteStreamsRef.current.get(peerId) ?? new MediaStream()
          const mediaTrack = track.mediaStreamTrack

          if (track.kind === Track.Kind.Video) {
            associateLiveKitVideoTrack(mediaTrack, track)
          }

          if (pub.source === Track.Source.ScreenShare) {
            markRemoteVideoTrackSource(mediaTrack, 'screen')
            markWindowShareTrack(mediaTrack, pub.trackName === WINDOW_SHARE_TRACK_NAME)
            remoteScreenTrackIdsRef.current.add(mediaTrack.id)
          } else if (pub.source === Track.Source.ScreenShareAudio) {
            markRemoteAudioTrackSource(mediaTrack, 'screen')
          } else if (pub.source === Track.Source.Camera) {
            markRemoteVideoTrackSource(mediaTrack, 'camera')
            remoteScreenTrackIdsRef.current.delete(mediaTrack.id)
          }
          if (track.kind === Track.Kind.Audio && pub.source !== Track.Source.ScreenShareAudio) {
            markRemoteAudioTrackSource(mediaTrack, 'voice')
          }
          setRemoteMicrophoneTrackPlaybackMuted(mediaTrack, remoteMicrophonePlaybackMutedRef.current)

          for (const existing of combined.getTracks()) {
            if (existing.id === mediaTrack.id || existing.kind !== mediaTrack.kind) continue
            const sameLogicalSource = mediaTrack.kind === 'audio'
              ? isScreenShareAudioTrack(existing) === (pub.source === Track.Source.ScreenShareAudio)
              : pub.source === Track.Source.ScreenShare
                ? remoteScreenTrackIdsRef.current.has(existing.id)
                : !remoteScreenTrackIdsRef.current.has(existing.id)
            if (existing.readyState === 'ended' || sameLogicalSource) {
              combined.removeTrack(existing)
              remoteScreenTrackIdsRef.current.delete(existing.id)
            }
          }

          const isScreenPicture = pub.source === Track.Source.ScreenShare
          mediaTrack.onmute = () => {
            // The picture stopped arriving in the middle of a watched stream.
            if (isScreenPicture && watchedRemoteScreenPeerIdsRef.current.has(peerId)) remoteScreenWatchdogRef.current?.watch(peerId)
            setRemoteMicrophoneTrackPlaybackMuted(mediaTrack, remoteMicrophonePlaybackMutedRef.current)
            syncParticipantMediaState(participant)
            bumpRemote()
          }
          if (isScreenPicture && !mediaTrack.muted) remoteScreenWatchdogRef.current?.stop(peerId)
          mediaTrack.onunmute = () => {
            if (isScreenPicture) remoteScreenWatchdogRef.current?.stop(peerId)
            setRemoteMicrophoneTrackPlaybackMuted(mediaTrack, remoteMicrophonePlaybackMutedRef.current)
            syncParticipantMediaState(participant)
            bumpRemote()
          }
          mediaTrack.onended = () => {
            syncParticipantMediaState(participant)
            removeRemoteTrack(peerId, mediaTrack.id)
            updateRoomStats()
          }

          if (!combined.getTracks().some((t) => t.id === mediaTrack.id)) {
            combined.addTrack(mediaTrack)
          }
          remoteStreamsRef.current.set(peerId, combined)
          bumpRemote()

          if (track.kind === Track.Kind.Audio) restartRemoteSpeakingMonitor(peerId, combined)
          syncParticipantMediaState(participant)
          updateRoomStats()
        })
        .on(RoomEvent.TrackMuted, handleRemoteTrackMuteChanged)
        .on(RoomEvent.TrackUnmuted, handleRemoteTrackMuteChanged)
        .on(RoomEvent.TrackUnpublished, (publication, participant) => {
          if (publication.source === Track.Source.ScreenShare) {
            scheduleRemoteMediaStopCue(participant, 'screen')
            const peerId = participant.identity
            // LiveKit can report the new publication before the end of the old one.
            const republished = [...participant.trackPublications.values()].some((other) => (
              other.source === Track.Source.ScreenShare && other.trackSid !== publication.trackSid
            ))
            if (!republished) awaitWatchedScreen(peerId, SCREEN_REPUBLISH_GRACE_MS)
          }
          syncParticipantMediaState(participant)
          updateRoomStats()
        })
        .on(RoomEvent.TrackUnsubscribed, (track, _pub, participant) => {
          const peerId = participant.identity
          const mediaTrack = track.mediaStreamTrack
          removeRemoteTrack(peerId, mediaTrack.id)

          syncParticipantMediaState(participant)
          updateRoomStats()
        })
        .on(RoomEvent.TrackSubscriptionFailed, (trackSid, participant) => {
          const publication = participant.trackPublications.get(trackSid)
          if (publication) retryRemotePublicationSubscription(publication, participant.identity)
        })
        .on(RoomEvent.ParticipantDisconnected, (participant, reason) => {
          queueParticipantCue(participant.identity, false, reason)
          reconcileLiveKitVoicePresence(participant.identity, channelId, false)
          userHiddenRemoteMediaKeysRef.current.delete(remoteMediaSubscriptionKey(participant.identity, 'camera'))
          userHiddenRemoteMediaKeysRef.current.delete(remoteMediaSubscriptionKey(participant.identity, 'screen'))
          if (reason === DisconnectReason.CLIENT_INITIATED || reason === DisconnectReason.PARTICIPANT_REMOVED) {
            forgetWatchedScreen(participant.identity)
          } else {
            awaitWatchedScreen(participant.identity, SCREEN_RETURN_GRACE_MS)
          }
          closePeer(participant.identity)
          updateRoomStats()
        })
        .on(RoomEvent.ParticipantConnected, (participant) => {
          queueParticipantCue(participant.identity, true)
          reconcileLiveKitVoicePresence(participant.identity, channelId, true)
          participant.trackPublications.forEach((publication) => {
            syncRemotePublicationSubscription(publication, participant.identity)
          })
          syncParticipantMediaState(participant)
          updateRoomStats()
        })
        .on(RoomEvent.SignalReconnecting, () => {
          suspendParticipantCues()
          updateRoomStats()
        })
        .on(RoomEvent.Reconnecting, () => {
          if (roomRef.current === room) callHadOutageRef.current = true
          suspendParticipantCues()
          reportObservabilityEvent('livekit_reconnect_started')
          console.warn('[useLiveKitVoice] LiveKit Room reconnecting...')
          updateRoomStats()
        })
        .on(RoomEvent.Reconnected, () => {
          if (roomRef.current !== room) return
          hydrateParticipantCues()
          reportObservabilityEvent('livekit_reconnect_succeeded')
          mediaReconnectedHandlerRef.current()
          updateRoomStats()
          refreshLocalStreams()
          void publishModeratedMicrophone()
          void recoverForegroundVoice()
          // Re-subscribe to all existing remote participants' tracks
          const currentRoom = roomRef.current
          if (currentRoom) {
            syncRemoteSubscriptions(currentRoom)
            currentRoom.remoteParticipants.forEach((participant) => {
              reconcileLiveKitVoicePresence(participant.identity, channelId, true)
              participant.trackPublications.forEach((publication) => {
                const mediaTrack = publication.track?.mediaStreamTrack
                if (mediaTrack) {
                  setRemoteMicrophoneTrackPlaybackMuted(mediaTrack, remoteMicrophonePlaybackMutedRef.current)
                }
                const stream = remoteStreamsRef.current.get(participant.identity)
                if (publication.isDesired && mediaTrack && !stream?.getTrackById(mediaTrack.id)) {
                  retryRemotePublicationSubscription(publication, participant.identity, 50)
                }
              })
              syncParticipantMediaState(participant)
            })
          }
        })
        .on(RoomEvent.Disconnected, (reason) => {
          suspendParticipantCues()
          if (roomRef.current === room) {
            reportObservabilityEvent('livekit_disconnected')
          }
          // LiveKit allows one participant per identity, so joining from another tab or device
          // of the same account disconnects this one.
          if (roomRef.current === room && reason === DisconnectReason.DUPLICATE_IDENTITY) {
            voiceSessionMovedHandlerRef.current()
          }
          if (!import.meta.env.PROD) {
            console.warn('[useLiveKitVoice] LiveKit Room disconnected, reason:', reason)
          }
          updateRoomStats()
          finalMediaDisconnectHandlerRef.current(roomRef.current === room, reason)
        })

      const connectPromise = room.connect(ws_url, lkToken, {
        // Hydrate existing microphone publications atomically with room join.
        // Selective media rules immediately unsubscribe unwatched screen
        // shares and hidden video without racing required voice audio.
        autoSubscribe: LIVEKIT_AUTO_SUBSCRIBE,
        rtcConfig: iceServers ? { iceServers } : undefined,
      })
      let connectionTimer: ReturnType<typeof setTimeout> | undefined
      const timeoutPromise = new Promise<never>((_, reject) => {
        connectionTimer = setTimeout(() => reject(new Error('LiveKit connection timeout after 15 seconds')), 15000)
      })
      try { await Promise.race([connectPromise, timeoutPromise]) } finally { clearTimeout(connectionTimer) }
      ensureCurrentJoin()
      joinTiming.mark('connectionMs')
      hydrateParticipantCues()

      room.remoteParticipants.forEach((participant) => {
        reconcileLiveKitVoicePresence(participant.identity, channelId, true)
        rememberExistingRemoteMedia(participant)
        participant.trackPublications.forEach((publication) => {
          syncRemotePublicationSubscription(publication, participant.identity)
        })
        syncParticipantMediaState(participant)
      })
      updateRoomStats()
      remoteMediaStartCueReadyRef.current = true

      // Publish the track directly to LiveKit.
      unpublishedMicTrackRef.current = publishTrack
      if (publishAllowed && publishTrack) {
        const pub = await room.localParticipant.publishTrack(publishTrack, getMicrophonePublishOptions())
        ensureCurrentJoin()
        micPublished = true
        localAudioTrackRef.current = pub.track as LocalAudioTrack
        await setLocalMicMuted(desiredMicMutedRef.current)
        ensureCurrentJoin()
      } else if (publishTrack) {
        publishTrack.enabled = false
        if (rawMicTrackRef.current) rawMicTrackRef.current.enabled = false
      }
      updateVoiceDiagnostics({
        livekit: {
          roomState: String(room.state),
          participants: getLiveKitParticipantCount(String(room.state), room.remoteParticipants.size),
          remoteStreams: remoteStreamsRef.current.size,
          adaptiveStream: true,
          dynacast: true,
          microphonePublished: micPublished,
          microphoneSource,
          microphoneAudioPreset: 'music',
          microphoneDtx: true,
          microphoneRed: true,
          microphoneForceStereo: false,
        },
      })

      if (String(room.state) !== 'connected') {
        throw new Error('LiveKit disconnected before voice presence was registered')
      }

      refreshLocalStreams()
      // Monitor the exact source selected for publication.
      if (micPublished) startLocalSpeakingMonitor(vadStreamRef.current)

      if (micPublished && voiceMode === 'push_to_talk') {
        await setLocalMicMuted(true)
      }
      ensureCurrentJoin()

      joinedChannelIdRef.current = channelId
      if (userId && isTauri()) rememberVoiceCall(userId, channelId)
      reconcileLiveKitVoicePresence(userId, channelId, true)
      send('JoinVoice', {
        channel_id: channelId,
        participant_sid: room.localParticipant.sid,
      })
      reportedParticipantSidRef.current = room.localParticipant.sid
      setJoinedChannelId(channelId)
      useAppStore.getState().setJoinedVoiceChannelId(channelId)
      if (!micPublished && !listenOnly) void publishModeratedMicrophone()
      send('SetVoiceControl', { muted: selfMutedRef.current, deafened: selfDeafenedRef.current, screen_sharing: false, camera_on: false })
      playVoiceCue('join')
      reportObservabilityEvent('voice_join_succeeded')
      joinTiming.mark('publicationMs')
      setLastJoinMs(joinTiming.finish('connected'))
    } catch (e: unknown) {
      // Any failure of an attempt that a leave, a newer join or the join watchdog already ended
      // is a cancellation: the attempt no longer owns the shared voice state.
      const cancelled = e instanceof VoiceJoinCancelledError || joinAttemptRef.current !== attempt
      if (cancelled) {
        // Release what this attempt captured; a leave may have run before these existed.
        attemptCancelGate?.()
        preflightStream?.getTracks().forEach((track) => track.stop())
        if (attemptRoom && roomRef.current !== attemptRoom) {
          attemptRoom.removeAllListeners()
          try { await attemptRoom.disconnect() } catch { /* The room is already closing. */ }
        }
        // A newer join or call owns the shared refs; leave/unmount falls through to release them.
        if (isJoiningRef.current || joinedChannelIdRef.current) return
      } else {
        joinTiming.finish('failed')
        // An attempt that will be retried stays quiet; only the final failure is reported.
        if (!(options?.willRetryConnectionFailure && isRetryableVoiceJoinError(e))) {
          reportObservabilityEvent('voice_join_failed')
          const msg = (e as Error)?.message ?? t('Failed to join voice')
          setLastError(msg)
        }
      }
      remoteMediaStartCueReadyRef.current = false
      remoteMediaStartCueKeysRef.current.clear()
      remoteScreenStopCueTimersRef.current.forEach(clearTimeout)
      remoteScreenStopCueTimersRef.current.clear()
      const failedRoom = roomRef.current
      participantCueCleanupRef.current?.()
      participantCueCleanupRef.current = null
      roomRef.current = null
      failedRoom?.removeAllListeners()
      try { await failedRoom?.disconnect() } catch { /* Continue releasing local capture after a failed disconnect. */ }
      remoteSubscriptionRetryTimersRef.current.forEach(clearTimeout)
      remoteSubscriptionRetryTimersRef.current.clear()
      remoteMonitorCleanupsRef.current.forEach((cleanup) => cleanup())
      remoteMonitorCleanupsRef.current.clear()
      remoteStreamsRef.current.clear()
      bumpRemote()
      stopLocalSpeakingMonitor()
      gateCancelRef.current?.()
      gateCancelRef.current = null
      destroyRnnoise()
      localAudioTrackRef.current?.stop()
      localAudioTrackRef.current = null
      unpublishedMicTrackRef.current?.stop()
      unpublishedMicTrackRef.current = null
      rawMicTrackRef.current?.stop()
      rawMicTrackRef.current = null
      vadStreamRef.current = null
      inputGainNodeRef.current = null
      cleanupLocalMedia()
      preflightStream?.getTracks().forEach((track) => track.stop())
      setLocalStream(null)
      setRoomState('disconnected')
      setParticipantCount(0)
      if (cancelled) return
      throw e
    } finally {
      if (joinAttemptRef.current === attempt) {
        isJoiningRef.current = false
        setIsJoining(false)
        useAppStore.getState().setVoiceJoinStage(null)
      }
    }
    }, [applyLocalMicSettings, awaitWatchedScreen, buildMicSendTrack, cleanupLocalMedia, clearScreenRepublishTimer, closePeer, destroyRnnoise, forgetWatchedScreen, getAudioContext, getMicrophoneStream, getScreenShareEncoding, getInputVolumeFactor, playRemoteMediaStartCue, playVoiceCue, publishModeratedMicrophone, recoverForegroundVoice, refreshLocalStreams, rememberExistingRemoteMedia, remoteMediaSubscriptionKey, removeRemoteTrack, restartRemoteSpeakingMonitor, retryRemotePublicationSubscription, scheduleRemoteMediaStopCue, send, setLocalMicMuted, startLocalSpeakingMonitor, stopLocalSpeakingMonitor, syncParticipantMediaState, syncRemotePublicationSubscription, syncRemoteSubscriptions, token, updateRoomStats, userId, voiceMode])

  // `skipServerLeave` is for a session another tab or device took over: the account stays in
  // voice there, so this device neither ends the session nor removes itself from the channel.
  const leaveVoice = useCallback((options?: { skipLeaveSound?: boolean; skipRoomDisconnect?: boolean; skipServerLeave?: boolean }) => {
    joinAttemptRef.current += 1
    listenOnlyRef.current = false
    setMicrophoneUnavailable(false)
    isJoiningRef.current = false
    setIsJoining(false)
    // A join stuck in a step that never settles still ends for its caller now.
    const pendingJoinAborts = [...pendingJoinAbortsRef.current]
    pendingJoinAbortsRef.current.clear()
    pendingJoinAborts.forEach((abort) => abort())
    useAppStore.getState().setVoiceJoinStage(null)
    setLastJoinMs(null)
    participantCueCleanupRef.current?.()
    participantCueCleanupRef.current = null
    const departingChannelId = joinedChannelIdRef.current
    if (departingChannelId && !options?.skipLeaveSound) playVoiceCue('leave')
    setLastError(null)
    if (!options?.skipServerLeave) send('LeaveVoice', null)
    joinedChannelIdRef.current = null
    forgetVoiceCall()
    backgroundMicSwitch.reset()
    remoteMediaStartCueReadyRef.current = false
    remoteMediaStartCueKeysRef.current.clear()
    remoteScreenStopCueTimersRef.current.forEach(clearTimeout)
    remoteScreenStopCueTimersRef.current.clear()
    remoteSubscriptionRetryTimersRef.current.forEach(clearTimeout)
    remoteSubscriptionRetryTimersRef.current.clear()
    userHiddenRemoteMediaKeysRef.current.clear()
    screenRepublishTimersRef.current.forEach(clearTimeout)
    screenRepublishTimersRef.current.clear()
    remoteScreenWatchdogRef.current?.stopAll()
    watchedRemoteScreenPeerIdsRef.current.clear()
    setWatchedRemoteScreenPeerIds(new Set())
    setJoinedChannelId(null)
    useAppStore.getState().setJoinedVoiceChannelId(null)
    if (userId && !options?.skipServerLeave) {
      if (departingChannelId) reconcileLiveKitVoicePresence(userId, departingChannelId, false)
      useAppStore.getState().setVoiceCamera(userId, false)
    }
    remoteMonitorCleanupsRef.current.forEach((c) => c())
    remoteMonitorCleanupsRef.current.clear()

    stopLocalSpeakingMonitor()
    gateCancelRef.current?.()
    gateCancelRef.current = null

    const room = roomRef.current
    roomRef.current = null
    localAudioTrackRef.current?.stop()
    localAudioTrackRef.current = null
    unpublishedMicTrackRef.current?.stop()
    unpublishedMicTrackRef.current = null
    destroyRnnoise()
    if (rawMicTrackRef.current) rawMicTrackRef.current.onended = null
    rawMicTrackRef.current?.stop()
    rawMicTrackRef.current = null
    vadStreamRef.current = null
    inputGainNodeRef.current = null
    localCameraTrackRef.current = null
    localScreenTracksRef.current = []

    if (room && !options?.skipRoomDisconnect) room.disconnect()

    setRoomState('disconnected')
    setParticipantCount(0)

    remoteStreamsRef.current.clear()
    bumpRemote()
    cleanupLocalMedia()

    setLocalStream(null)
    setScreenStream(null)
    setCameraStream(null)
    setCameraFacingMode('user')
    setCanSwitchCamera(false)
  }, [backgroundMicSwitch, cleanupLocalMedia, destroyRnnoise, playVoiceCue, send, stopLocalSpeakingMonitor, userId])

  // Runs one join attempt under a watchdog. A step other than the microphone prompt that makes
  // no progress for VOICE_JOIN_STALL_MS ends the attempt the way leaving does; a leave settles
  // the wait at once, so a stuck attempt never keeps the next join from starting.
  const runWatchedJoinAttempt = useCallback((
    channelId: string,
    options?: { preflightStream?: MediaStream; listenOnly?: boolean; willRetryConnectionFailure?: boolean },
  ): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let settleEarly: (error?: Error) => void = () => {}
    const early = new Promise<void>((resolve, reject) => {
      settleEarly = (error) => (error ? reject(error) : resolve())
    })
    // A stuck step may never reach the attempt's own cleanup, so the microphone it was given is
    // released here; the attempt stops it too if it resumes later.
    const releasePreflight = () => options?.preflightStream?.getTracks().forEach((track) => track.stop())
    const abort = () => {
      settleEarly()
      releasePreflight()
    }
    pendingJoinAbortsRef.current.add(abort)
    const attemptPromise = joinVoiceAttempt(channelId, {
      ...options,
      onStage: (stage) => {
        clearTimeout(timer)
        if (!stage || stage === 'microphoneMs') return
        timer = setTimeout(() => {
          pendingJoinAbortsRef.current.delete(abort)
          settleEarly(new VoiceJoinStalledError(VOICE_JOIN_STALLED_MESSAGE))
          leaveVoice({ skipLeaveSound: true, skipServerLeave: true })
          releasePreflight()
        }, VOICE_JOIN_STALL_MS)
      },
    })
    attemptPromise.catch(() => {
      // Settled through the race below; a stuck attempt that fails later is already handled.
    })
    return Promise.race([attemptPromise, early]).finally(() => {
      clearTimeout(timer)
      pendingJoinAbortsRef.current.delete(abort)
    })
  }, [joinVoiceAttempt, leaveVoice])

  // A join whose connection timed out, dropped or stopped responding is retried once, quietly:
  // the failed attempt released the microphone, so the retry captures it again. Leaving or
  // starting another join in the meantime cancels the retry.
  const joinVoice = useCallback(async (channelId: string, options?: { preflightStream?: MediaStream; listenOnly?: boolean }) => {
    if (!options?.listenOnly) preloadRnnoise()
    const generation = joinAttemptRef.current
    try {
      await runWatchedJoinAttempt(channelId, { ...options, willRetryConnectionFailure: true })
    } catch (error) {
      const stalled = error instanceof VoiceJoinStalledError
      // The attempt counts one generation, and a watchdog stop counts another.
      const untouched = joinAttemptRef.current === generation + (stalled ? 2 : 1)
      if (!(stalled || isRetryableVoiceJoinError(error)) || !untouched) throw error
      try {
        await runWatchedJoinAttempt(channelId, options?.listenOnly ? { listenOnly: true } : undefined)
      } catch (retryError) {
        // A stopped attempt reports nothing itself, so its final failure is reported here.
        if (retryError instanceof VoiceJoinStalledError) {
          reportObservabilityEvent('voice_join_failed')
          setLastError(retryError.message)
        }
        throw retryError
      }
    }
  }, [runWatchedJoinAttempt])

  const moveVoice = useCallback(async (channelId: string) => {
    const currentChannelId = joinedChannelIdRef.current
    if (!currentChannelId || currentChannelId === channelId) {
      await joinVoice(channelId)
      return
    }

    // Reuse the already-authorized microphone source while switching rooms.
    // Starting a fresh getUserMedia request can be suspended by browsers when
    // a moderator moves a member whose tab is in the background.
    const preservedMicStream = cloneLiveMicrophoneStream(rawMicTrackRef.current)
    const wasListening = listenOnlyRef.current

    leaveVoice({ skipLeaveSound: true })
    try {
      await joinVoice(channelId, preservedMicStream
        ? { preflightStream: preservedMicStream }
        : wasListening ? { listenOnly: true } : undefined)
    } catch (error) {
      preservedMicStream?.getTracks().forEach((track) => track.stop())
      throw error
    }
  }, [joinVoice, leaveVoice])

  useEffect(() => {
    finalMediaDisconnectHandlerRef.current = (isCurrentRoom, reason) => {
      const channelId = joinedChannelIdRef.current
      const reconciled = reconcileFinalMediaDisconnect({
        channelId,
        alreadyReconciled: finalMediaDisconnectReconciledRef.current,
        isCurrentRoom,
        leaveVoice,
      })
      if (!reconciled) return
      finalMediaDisconnectReconciledRef.current = true
      if (!channelId) return
      // Removed during the outage: LiveKit says so before the server's own notice can arrive.
      if (reason === DisconnectReason.PARTICIPANT_REMOVED && callHadOutageRef.current) {
        playVoiceCue('leave')
        useToastStore.getState().pushToast({
          level: 'info',
          title: t('Removed from voice'),
          message: t('You were removed from the voice channel while your connection was away.'),
        })
        return
      }
      if (!isLostCall(reason)) return
      playVoiceCue('leave')
      announceLostCall(channelId)
    }
  }, [leaveVoice, playVoiceCue])

  useEffect(() => {
    moderatorRemovalRef.current = null
    callToReturnToRef.current = null
    callHadOutageRef.current = false
    clearTimeout(returnTimerRef.current)
    if (joinedChannelId) useToastStore.getState().dismissToast(LOST_CALL_TOAST)
  }, [joinedChannelId])

  const stopScreenShare = useCallback(() => {
    screenShareRunRef.current += 1
    const room = roomRef.current
    if (!room) return
    const pubs = room.localParticipant.trackPublications
    pubs.forEach((pub) => {
      if (pub.source === Track.Source.ScreenShare || pub.source === Track.Source.ScreenShareAudio) {
        if (pub.track) room.localParticipant.unpublishTrack(pub.track)
      }
    })
    localScreenTracksRef.current.forEach((t) => t.stop())
    localScreenTracksRef.current = []
    refreshLocalStreams()
    const control = useAppStore.getState().voiceControls[userId ?? '']
    send('SetVoiceControl', { muted: selfMutedRef.current, deafened: selfDeafenedRef.current, screen_sharing: false, camera_on: !!control?.cameraOn })
  }, [refreshLocalStreams, send, userId])

  // A share or camera whose H.264 encoder turns out to be software goes on with VP9 (share) or VP8
  // (camera), and this device keeps that codec for it (hardwareVideoCodec.ts). Viewers see the
  // video restart once. Resolves with the encoder kind and, after a switch, the new codec.
  const replaceSoftwareH264Video = useCallback(async ({ room, kind, isCurrent, prepare, publishOptions, onFailed }: {
    room: Room
    kind: VideoSourceKind
    isCurrent: () => boolean
    /** Runs once the device is known to encode in software, before the video is published again. */
    prepare?: (mediaTrack: MediaStreamTrack) => Promise<void>
    publishOptions: (codec: VideoCodec) => TrackPublishOptions
    onFailed: () => void
  }): Promise<{ encoder: VideoEncoderKind; codec?: VideoCodec; options?: TrackPublishOptions }> => {
    const source = kind === 'screen' ? Track.Source.ScreenShare : Track.Source.Camera
    const findTrack = () => room.localParticipant.getTrackPublication(source)?.videoTrack
    const encoder = await detectVideoEncoder(async () => {
      const sender = findTrack()?.sender
      return sender ? [...(await sender.getStats()).values()] : null
    }, isCurrent)
    const track = findTrack()
    if (encoder !== 'software' || !isCurrent() || !track) return { encoder }

    rememberSoftwareH264(kind)
    const mediaTrack = track.mediaStreamTrack
    await prepare?.(mediaTrack).catch(() => undefined)
    if (!isCurrent()) return { encoder }
    const codec = kind === 'screen' ? getPreferredScreenShareCodec() : getPreferredCameraCodec()
    const options = publishOptions(codec)
    try {
      await room.localParticipant.unpublishTrack(track, false)
      if (!isCurrent()) return { encoder }
      await room.localParticipant.publishTrack(mediaTrack, options)
      refreshLocalStreams()
      return { encoder, codec, options }
    } catch {
      // The picture is gone for the viewers: end it as if it had stopped.
      if (isCurrent()) onFailed()
      return { encoder }
    }
  }, [refreshLocalStreams])

  const startScreenShare = useCallback(async (): Promise<ScreenShareStartResult> => {
    const room = roomRef.current
    if (!room) throw new Error('Join a voice channel before sharing your screen')
    stopScreenShare()
    const shareRun = screenShareRunRef.current + 1
    screenShareRunRef.current = shareRun

    const capture: ScreenShareCaptureResult = await getScreenStream()
    const { stream, diagnostics } = capture
    const screenShareAudioDiagnostics = diagnostics.audioCaptured ? {
      audioPreset: 'musicHighQualityStereo' as const,
      audioMaxBitrateKbps: 128 as const,
      audioDtx: false as const,
      audioRed: true as const,
      audioForceStereo: true as const,
    } : {}
    const tracks = stream.getTracks()
    localScreenTracksRef.current = tracks
    const publishedTracks: MediaStreamTrack[] = []
    let videoPublished = false
    let audioPublished = false
    let publishedCodec: string | undefined
    let publishedScalabilityMode: string | undefined
    let publishedWithSimulcast = false
    let publishedCapture: CaptureSize | undefined

    try {
      for (const track of tracks) {
        const screenVideo = track.kind === 'video' ? getScreenShareEncoding() : undefined
        if (track.kind === 'video' && screenVideo && 'contentHint' in track) {
          try { track.contentHint = screenVideo.contentHint } catch { /* ignore */ }
        }
        if (track.kind === 'audio' && 'contentHint' in track) {
          try { track.contentHint = 'music' } catch { /* ignore */ }
        }
        if (screenVideo) publishedCapture = await readCaptureSize(track)
        const options: TrackPublishOptions = screenVideo
          ? getScreenSharePublishOptions(screenVideo, undefined, {
            isWindow: track.getSettings().displaySurface === 'window',
            capture: publishedCapture,
          })
          : getScreenShareAudioPublishOptions()
        if (track.kind === 'video') {
          publishedCodec = options.videoCodec
          publishedScalabilityMode = options.scalabilityMode
          publishedWithSimulcast = options.simulcast !== false
        }
        await room.localParticipant.publishTrack(track, options)
        publishedTracks.push(track)
        if (track.kind === 'video') videoPublished = true
        if (track.kind === 'audio') audioPublished = true
      }
    } catch (error) {
      await Promise.allSettled(publishedTracks.map((track) => (
        room.localParticipant.unpublishTrack(track)
      )))
      tracks.forEach((track) => {
        track.onended = null
        track.stop()
      })
      localScreenTracksRef.current = []
      updateVoiceDiagnostics({
        screenShare: {
          ...diagnostics,
          ...screenShareAudioDiagnostics,
          videoPublished: false,
          audioPublished: false,
          simulcast: publishedWithSimulcast,
          codec: publishedCodec,
          scalabilityMode: publishedScalabilityMode,
        },
      })
      refreshLocalStreams()
      throw error
    }

    updateVoiceDiagnostics({
      screenShare: {
        ...diagnostics,
        ...screenShareAudioDiagnostics,
        videoPublished,
        audioPublished,
        simulcast: publishedWithSimulcast,
        codec: publishedCodec,
        scalabilityMode: publishedScalabilityMode,
      },
    })
    const videoTrack = stream.getVideoTracks()[0]
    if (videoTrack && publishedCodec === 'h264') {
      void replaceSoftwareH264Video({
        room,
        kind: 'screen',
        isCurrent: () => (
          screenShareRunRef.current === shareRun && roomRef.current === room && videoTrack.readyState === 'live'
        ),
        // Auto quality drops to 30 fps on a software encoder (screenShareQuality.ts).
        prepare: async (mediaTrack) => { await applyScreenShareTrackProfile(mediaTrack) },
        publishOptions: (codec) => getScreenSharePublishOptions(
          getScreenShareEncoding(),
          codec,
          { isWindow: videoTrack.getSettings().displaySurface === 'window', capture: publishedCapture },
        ),
        onFailed: stopScreenShare,
      }).then(({ encoder, codec, options }) => {
        if (screenShareRunRef.current !== shareRun) return
        // Browsers may hide the encoder's kind ('unknown'); the Windows desktop app needs no watching.
        if (encoder !== 'software' && !isTauri()) {
          void watchShareFrameDrops(
            () => room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.videoTrack?.sender,
            () => screenShareRunRef.current === shareRun && roomRef.current === room && videoTrack.readyState === 'live',
          )
        }
        updateVoiceDiagnostics({
          screenShare: {
            ...getVoiceDiagnosticsSnapshot()?.screenShare,
            encoder,
            ...(codec && options ? {
              codec,
              codecFallbackFrom: 'h264',
              scalabilityMode: options.scalabilityMode,
              simulcast: options.simulcast !== false,
            } : {}),
          },
        })
      })
    }
    if (videoTrack) {
      void watchUploadBandwidth(
        'screen',
        () => room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.videoTrack?.sender,
        () => screenShareRunRef.current === shareRun && roomRef.current === room && videoTrack.readyState === 'live',
      )
      videoTrack.onended = () => {
        screenShareRunRef.current += 1
        const currentRoom = roomRef.current
        if (!currentRoom) return
        currentRoom.localParticipant.trackPublications.forEach((pub) => {
          if (pub.source === Track.Source.ScreenShare || pub.source === Track.Source.ScreenShareAudio) {
            if (pub.track) currentRoom.localParticipant.unpublishTrack(pub.track)
          }
        })
        localScreenTracksRef.current.forEach((t) => t.stop())
        localScreenTracksRef.current = []
        refreshLocalStreams()
        const localControl = useAppStore.getState().voiceControls[userId ?? '']
        send('SetVoiceControl', {
          muted: selfMutedRef.current,
          deafened: selfDeafenedRef.current,
          screen_sharing: false,
          camera_on: !!localControl?.cameraOn,
        })
      }
    }
    refreshLocalStreams()
    const control = useAppStore.getState().voiceControls[userId ?? '']
    send('SetVoiceControl', { muted: selfMutedRef.current, deafened: selfDeafenedRef.current, screen_sharing: true, camera_on: !!control?.cameraOn })
    return {
      hasAudio: diagnostics.audioCaptured === true,
      audioPublished,
    }
  }, [applyScreenShareTrackProfile, getScreenShareEncoding, getScreenStream, refreshLocalStreams, replaceSoftwareH264Video, send, stopScreenShare, userId])

  // A quality the sharer picks while sharing applies without restarting the share: the capture gets
  // the new size and frame rate, the sender the new bitrate and frame rate caps.
  const setScreenShareQuality = useCallback(async (quality: ScreenShareQuality) => {
    storeScreenShareQuality(quality)
    const track = roomRef.current?.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.videoTrack
    if (!track) return
    const { profile, constraintsApplied } = await applyScreenShareTrackProfile(track.mediaStreamTrack)
    const encoding = getScreenShareEncoding()
    // The capture takes a moment to change its size.
    await new Promise((resolve) => setTimeout(resolve, 300))
    const capture = await readCaptureSize(track.mediaStreamTrack)
    if (track.publishOptions) {
      const smallLayer = screenShareSmallLayer(capture, encoding.maxFramerate)
      track.publishOptions = {
        ...track.publishOptions,
        screenShareEncoding: { maxBitrate: encoding.maxBitrate, maxFramerate: encoding.maxFramerate },
        screenShareSimulcastLayers: smallLayer ? [smallLayer] : [],
      }
    }
    const sender = track.sender
    if (sender) {
      const keepInactiveLayers = typeof navigator !== 'undefined' && /firefox/i.test(navigator.userAgent)
      // A dynacast layer switch may change the parameters meanwhile: read them again and retry once.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const params = sender.getParameters()
        params.encodings = applyScreenShareSenderEncoding(params.encodings ?? [], encoding, capture, { keepInactiveLayers })
        try {
          await sender.setParameters(params)
          // LiveKit keeps its own copy of the encodings to restore a layer it parked on Firefox;
          // keep that copy in step so a restored layer gets the new values.
          const internal = track as unknown as { encodings?: RTCRtpEncodingParameters[] }
          if (internal.encodings) internal.encodings = applyScreenShareSenderEncoding(internal.encodings, encoding, capture)
          break
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
      }
    }
    updateVoiceDiagnostics({
      screenShare: {
        ...getVoiceDiagnosticsSnapshot()?.screenShare,
        quality,
        requestedFramerate: profile.framerate,
        requestedHeight: profile.resolution === '720p' ? 720 : 1080,
        constraintsApplied,
      },
    })
  }, [applyScreenShareTrackProfile, getScreenShareEncoding])

  const startCamera = useCallback(async () => {
    const room = roomRef.current
    if (!room) throw new Error('Join a voice channel before turning on camera')
    if (cameraStream) return
    const stream = await getCameraStream()
    const track = stream.getVideoTracks()[0]
    if (!track) {
      stream.getTracks().forEach((t) => t.stop())
      throw new Error('No camera video track available')
    }
    localCameraTrackRef.current = track
    if ('contentHint' in track) {
      try { track.contentHint = 'motion' } catch { /* ignore */ }
    }
    const cameraRun = cameraRunRef.current + 1
    cameraRunRef.current = cameraRun
    const cameraOptions = getCameraPublishOptions()
    try {
      await room.localParticipant.publishTrack(track, cameraOptions)
    } catch (err) {
      track.stop()
      throw err
    }
    void watchUploadBandwidth(
      'camera',
      () => room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack?.sender,
      () => cameraRunRef.current === cameraRun && roomRef.current === room,
    )
    if (cameraOptions.videoCodec === 'h264') {
      void replaceSoftwareH264Video({
        room,
        kind: 'camera',
        isCurrent: () => cameraRunRef.current === cameraRun && roomRef.current === room,
        publishOptions: getCameraPublishOptions,
        onFailed: () => stopCameraRef.current(),
      })
    }
    setCameraFacingMode(cameraFacingModeFromTrack(track, 'user'))
    void refreshCameraSwitchAvailability()
    refreshLocalStreams()
    if (userId) {
      useAppStore.getState().setVoiceCamera(userId, true)
      const c = useAppStore.getState().voiceControls[userId]
      send('SetVoiceControl', { muted: selfMutedRef.current, deafened: selfDeafenedRef.current, screen_sharing: !!c?.screenSharing, camera_on: true })
    }
  }, [cameraStream, getCameraStream, refreshCameraSwitchAvailability, refreshLocalStreams, replaceSoftwareH264Video, send, userId])

  const switchCamera = useCallback(async () => {
    const room = roomRef.current
    if (!room) throw new Error('Join a voice channel before switching camera')

    const publication = room.localParticipant.getTrackPublication(Track.Source.Camera)
    const videoTrack = publication?.videoTrack
    if (!videoTrack) throw new Error('Turn on camera before switching camera')

    const targetFacingMode = nextCameraFacingMode(cameraFacingMode)
    const currentDeviceId = videoTrack.mediaStreamTrack.getSettings().deviceId
    let devices: MediaDeviceInfo[] = []

    try {
      devices = await Room.getLocalDevices('videoinput', false)
      if (devices.filter((device) => device.deviceId).length < 2) {
        setCanSwitchCamera(false)
        throw new Error('No alternate camera is available')
      }

      await videoTrack.restartTrack({
        facingMode: targetFacingMode,
        frameRate: { ideal: 30, max: 30 },
        resolution: { width: 1280, height: 720 },
      })

      const restartedDeviceId = videoTrack.mediaStreamTrack.getSettings().deviceId
      if (currentDeviceId && restartedDeviceId === currentDeviceId) {
        const alternateDevice = devices.find((device) => (
          device.deviceId && device.deviceId !== currentDeviceId
        ))
        if (alternateDevice) await videoTrack.setDeviceId({ exact: alternateDevice.deviceId })
      }
    } catch (error) {
      const activeDeviceId = videoTrack.mediaStreamTrack.getSettings().deviceId ?? currentDeviceId
      const alternateDevice = devices.find((device) => (
        device.deviceId && device.deviceId !== activeDeviceId
      ))
      if (!alternateDevice) throw error
      await videoTrack.setDeviceId({ exact: alternateDevice.deviceId })
    }

    const nextTrack = videoTrack.mediaStreamTrack
    localCameraTrackRef.current = nextTrack
    setCameraFacingMode(cameraFacingModeFromTrack(nextTrack, targetFacingMode))
    setCameraStream(new MediaStream([nextTrack]))
    await refreshCameraSwitchAvailability()
  }, [cameraFacingMode, refreshCameraSwitchAvailability])

  const stopCamera = useCallback(() => {
    cameraRunRef.current += 1
    const room = roomRef.current
    if (!room) return
    const pubs = room.localParticipant.trackPublications
    pubs.forEach((pub) => {
      if (pub.source === Track.Source.Camera) {
        if (pub.track) room.localParticipant.unpublishTrack(pub.track)
      }
    })
    localCameraTrackRef.current?.stop()
    localCameraTrackRef.current = null
    setCameraFacingMode('user')
    setCanSwitchCamera(false)
    refreshLocalStreams()
    if (userId) {
      useAppStore.getState().setVoiceCamera(userId, false)
      const c = useAppStore.getState().voiceControls[userId]
      send('SetVoiceControl', { muted: selfMutedRef.current, deafened: selfDeafenedRef.current, screen_sharing: !!c?.screenSharing, camera_on: false })
    }
  }, [refreshLocalStreams, send, userId])
  useEffect(() => {
    stopCameraRef.current = stopCamera
  }, [stopCamera])

  const setVoiceControls = useCallback(async (muted: boolean, deafened: boolean, screenSharing: boolean, cameraOn?: boolean) => {
    selfMutedRef.current = muted
    selfDeafenedRef.current = deafened
    if (!joinedChannelIdRef.current) return
    const store = useAppStore.getState()
    const camera = cameraOn ?? store.voiceControls[userId ?? '']?.cameraOn ?? false
    send('SetVoiceControl', { muted, deafened, screen_sharing: screenSharing, camera_on: camera })
    const control = store.voiceControls[userId ?? '']
    await setLocalMicMuted(muted || deafened || !!control?.serverMuted || !!control?.serverDeafened)
  }, [send, setLocalMicMuted, userId])

  /**
   * Turns the microphone on for a user who joined as a listener, without rejoining. Rejects with
   * the capture error while the microphone is still missing, not allowed or busy.
   */
  const enableMicrophone = useCallback(async () => {
    if (!listenOnlyRef.current) return
    // A server mute or deafen keeps the microphone from being published: stay a listener and say
    // so instead of hiding the notice with nothing sent.
    const control = useAppStore.getState().voiceControls[userId ?? '']
    const room = roomRef.current
    if (control?.serverMuted || control?.serverDeafened || (room && !room.localParticipant.permissions?.canPublish)) {
      throw new MicrophoneBlockedError()
    }
    listenOnlyRef.current = false
    try {
      await publishModeratedMicrophone({ rethrow: true })
    } catch (error) {
      if (joinedChannelIdRef.current) listenOnlyRef.current = true
      throw error
    }
    const raw = rawMicTrackRef.current
    if (raw) raw.onended = () => microphoneEndedHandlerRef.current(raw)
    setMicrophoneUnavailable(false)
  }, [publishModeratedMicrophone, userId])

  const setMemberVoiceControls = useCallback(
    (targetUserId: string, next: { muted?: boolean; deafened?: boolean }) => {
      const store = useAppStore.getState()
      const current = store.voiceControls[targetUserId] ?? {
        muted: false,
        deafened: false,
        serverMuted: false,
        serverDeafened: false,
        screenSharing: false,
        cameraOn: false,
      }
      send('SetVoiceControl', {
        target_user_id: targetUserId,
        muted: next.muted ?? current.serverMuted,
        deafened: next.deafened ?? current.serverDeafened,
        screen_sharing: !!current.screenSharing,
        camera_on: !!current.cameraOn,
      })
    },
    [send],
  )

  // Track the last known noise suppression setting so we only react to actual changes.
  const lastNsEnabledRef = useRef<boolean>(
    localStorage.getItem('voxpery-settings-noise-suppression') !== '0'
  )
  const lastEchoCancellationRef = useRef(isStoredEchoCancellationEnabled())
  const lastVoiceInputProfileRef = useRef(getStoredVoiceInputProfile())
  const lastSuppressionTuningRef = useRef(
    getStoredVoiceSuppressionTuning(localStorage.getItem('voxpery-settings-noise-suppression') !== '0')
  )

  useEffect(() => {
    const onSettingsChanged = () => {
      const nextInputDeviceId = getStoredVoiceInputDeviceId()
      if (nextInputDeviceId !== activeInputDeviceIdRef.current && joinedChannelIdRef.current) {
        void switchMicrophoneDevice()
        return
      }

      // Browsers fix the echo canceller when the capture starts, so a change needs a new one.
      const echoCancellation = isStoredEchoCancellationEnabled()
      const echoCancellationChanged = echoCancellation !== lastEchoCancellationRef.current
      lastEchoCancellationRef.current = echoCancellation
      if (echoCancellationChanged && joinedChannelIdRef.current) {
        void switchMicrophoneDevice()
        return
      }

      const nowProfile = getStoredVoiceInputProfile()
      const previousProfile = lastVoiceInputProfileRef.current
      const profileChanged = nowProfile !== previousProfile
      lastVoiceInputProfileRef.current = nowProfile

      const nowEnabled = localStorage.getItem('voxpery-settings-noise-suppression') !== '0'
      const wasEnabled = lastNsEnabledRef.current
      const suppressionChanged = nowEnabled !== wasEnabled
      lastNsEnabledRef.current = nowEnabled
      const nextSuppressionTuning = getStoredVoiceSuppressionTuning(nowEnabled)
      const previousSuppressionTuning = lastSuppressionTuningRef.current
      const suppressionTuningChanged = shouldRebuildSuppressionPipeline(previousSuppressionTuning, nextSuppressionTuning)
      lastSuppressionTuningRef.current = nextSuppressionTuning

      const gainNode = inputGainNodeRef.current
      if (gainNode) {
        gainNode.gain.value = getInputVolumeFactor()
      }

      const rawTrack = rawMicTrackRef.current
      void applyLocalMicSettings(rawTrack)

      const track = localAudioTrackRef.current
      if (track && joinedChannelIdRef.current) {
        if (suppressionChanged || profileChanged || suppressionTuningChanged) {
          const updated = updateMicProcessingSettings(nowEnabled)
          if (!updated) {
            void rebuildPublishedMicrophoneTrack()
          }
          return
        }
      }
    }
    window.addEventListener(VOICE_SETTINGS_CHANGED_EVENT, onSettingsChanged)
    return () => window.removeEventListener(VOICE_SETTINGS_CHANGED_EVENT, onSettingsChanged)
  }, [applyLocalMicSettings, getInputVolumeFactor, rebuildPublishedMicrophoneTrack, switchMicrophoneDevice, updateMicProcessingSettings])

  const leaveVoiceRef = useRef(leaveVoice)
  useEffect(() => {
    leaveVoiceRef.current = leaveVoice
  }, [leaveVoice])

  // Unmount only (logout, leaving the app shell): never keep the room or microphone alive.
  useEffect(() => () => {
    if (joinedChannelIdRef.current || isJoiningRef.current || roomRef.current) {
      leaveVoiceRef.current({ skipLeaveSound: true })
    }
  }, [])

  useEffect(() => {
    return () => {
      participantCueCleanupRef.current?.()
      participantCueCleanupRef.current = null
      destroyRnnoise()
      disconnectAudioContext()
    }
  }, [destroyRnnoise, disconnectAudioContext])

  // F5/Reload handling: If we are in a voice channel, aggressively tell the backend we are leaving
  // before the websocket is destroyed. This prevents ghost users from lingering in the UI.
  // `beforeunload` does not fire on every close (mobile browsers, a discarded tab), `pagehide`
  // does; the server ignores a second leave. LiveKit disconnects itself when the page goes away.
  useEffect(() => {
    const handleBeforeUnload = () => {
      const channelId = joinedChannelIdRef.current
      if (channelId) {
        send('LeaveVoice', null)
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    window.addEventListener('pagehide', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      window.removeEventListener('pagehide', handleBeforeUnload)
    }
  }, [send])

  // Quitting or restarting the desktop app and installing an update leave voice first, so the
  // others see the user leave at once instead of after the reconnect grace period (voiceExit.ts).
  useEffect(() => {
    const onLeaveForExit = (event: Event) => {
      if (!joinedChannelIdRef.current && !isJoiningRef.current && !roomRef.current) return
      const room = roomRef.current
      leaveVoiceRef.current({ skipLeaveSound: true, skipRoomDisconnect: true })
      ;(event as CustomEvent<LeaveVoiceForExitDetail>).detail.waitUntil(room ? room.disconnect() : Promise.resolve())
    }
    window.addEventListener(LEAVE_VOICE_FOR_EXIT_EVENT, onLeaveForExit)
    return () => window.removeEventListener(LEAVE_VOICE_FOR_EXIT_EVENT, onLeaveForExit)
  }, [])

  useEffect(() => {
    if (userId) return
    leaveVoice()
  }, [leaveVoice, userId])

  /** Reports the running call to the server again, which may have forgotten it. */
  const reportCallToServer = useCallback(() => {
    const room = roomRef.current
    const control = userId ? useAppStore.getState().voiceControls[userId] : null
    const participantSid = room?.localParticipant.sid ?? null
    reportedParticipantSidRef.current = participantSid
    resyncVoiceStateAfterReconnect({
      channelId: joinedChannelIdRef.current,
      roomState: room ? String(room.state) : null,
      participantSid,
      control: {
        muted: selfMutedRef.current,
        deafened: selfDeafenedRef.current,
        // A departure clears the store's controls, while the share and the camera go on.
        screenSharing: !!control?.screenSharing || localScreenTracksRef.current.length > 0,
        cameraOn: !!control?.cameraOn || localCameraTrackRef.current !== null,
      },
      send,
    })
    watchedRemoteScreenPeerIdsRef.current.forEach((publisherUserId) => {
      send('SetScreenShareWatching', {
        publisher_user_id: publisherUserId,
        watching: true,
      })
    })
    if (enlargedCameraPeerIdRef.current) {
      send('SetCameraWatching', { publisher_user_id: enlargedCameraPeerIdRef.current, watching: true })
    }
  }, [send, userId])

  const endLostCall = useCallback((channelId: string) => {
    leaveVoice({ skipLeaveSound: true })
    playVoiceCue('leave')
    announceLostCall(channelId)
  }, [leaveVoice, playVoiceCue])
  const endLostCallRef = useRef(endLostCall)
  useEffect(() => {
    endLostCallRef.current = endLostCall
  }, [endLostCall])

  /** Asks the server to list the user in the call again and ends the call when it does not. */
  const returnToCall = useCallback((channelId: string) => {
    returnedAtRef.current = Date.now()
    reportCallToServer()
    clearTimeout(returnTimerRef.current)
    returnTimerRef.current = setTimeout(() => {
      if (joinedChannelIdRef.current !== channelId || callToReturnToRef.current !== channelId) return
      // Without a live connection nobody could answer; the next one asks again.
      if (!useSocketStore.getState().isConnected) return
      callToReturnToRef.current = null
      if (userId && useAppStore.getState().voiceStates[userId] === channelId) return
      endLostCallRef.current(channelId)
    }, RETURN_TO_CALL_TIMEOUT_MS)
  }, [reportCallToServer, userId])

  useEffect(() => () => clearTimeout(returnTimerRef.current), [])

  useEffect(() => {
    mediaReconnectedHandlerRef.current = () => {
      outageEndedAtRef.current = Date.now()
      const channelId = joinedChannelIdRef.current
      if (!channelId) return
      const returning = callToReturnToRef.current === channelId
      // LiveKit joined again as a new participant. The end of the old one must not end the call.
      const newParticipant = roomRef.current?.localParticipant.sid !== reportedParticipantSidRef.current
      // A new live connection reports the call itself.
      if (!(returning || newParticipant) || replaceStalledConnection()) return
      if (returning) returnToCall(channelId)
      else reportCallToServer()
    }
  }, [replaceStalledConnection, reportCallToServer, returnToCall])

  useEffect(() => {
    const channelId = joinedChannelIdRef.current
    if (!channelId) return
    if (syncedJoinedVoiceChannelId !== null) return
    const removedByModerator = moderatorRemovalRef.current === channelId
    moderatorRemovalRef.current = null
    const answer = answerVoiceDeparture({
      removedByModerator,
      roomState: roomRef.current ? String(roomRef.current.state) : null,
      outageEndedAt: Math.max(outageEndedAtRef.current, useSocketStore.getState().silenceEndedAt),
      returnedAt: returnedAtRef.current,
      now: Date.now(),
    })
    if (answer === 'leave') {
      leaveVoice({ skipLeaveSound: true })
      return
    }
    if (answer === 'lost') {
      endLostCall(channelId)
      return
    }
    // The call goes on for this user, so the app keeps showing it.
    callToReturnToRef.current = channelId
    useAppStore.getState().setJoinedVoiceChannelId(channelId)
    if (answer === 'return' && !replaceStalledConnection()) returnToCall(channelId)
  }, [endLostCall, leaveVoice, replaceStalledConnection, returnToCall, syncedJoinedVoiceChannelId])

  // Another tab or device of the same account joined voice; the server tells only this one.
  useEffect(() => {
    voiceSessionMovedHandlerRef.current = () => {
      if (!joinedChannelIdRef.current && !isJoiningRef.current && !roomRef.current) return
      leaveVoice({ skipLeaveSound: true, skipServerLeave: true })
      useToastStore.getState().pushToast({
        level: 'info',
        title: t('Voice moved'),
        message: t('You joined voice on another device.'),
      })
    }
  }, [leaveVoice])

  useEffect(() => subscribe((evt: unknown) => {
    const event = evt as { type?: string; data?: { channel_id?: string } }
    if (event?.type === 'VoiceSessionMoved') voiceSessionMovedHandlerRef.current()
    // Sent just before the departure itself.
    if (event?.type === 'VoiceMemberDisconnected') moderatorRemovalRef.current = event.data?.channel_id ?? null
  }), [subscribe])

  // A share that ends, or whose owner drops out of voice, takes its viewers off the server's list.
  // When it starts again while this user still watches it (awaitWatchedScreen), they are put back
  // once the server knows about it.
  useEffect(() => {
    const ended = new Set<string>()
    return subscribe((evt: unknown) => {
      const event = evt as { type?: string; data?: { user_id?: string; channel_id?: string | null; screen_sharing?: boolean } }
      if (event?.type === 'VoiceStateUpdate' && event.data?.user_id && !event.data.channel_id) {
        if (watchedRemoteScreenPeerIdsRef.current.has(event.data.user_id)) ended.add(event.data.user_id)
        return
      }
      const publisherId = event?.type === 'VoiceControlUpdate' ? event.data?.user_id : undefined
      if (!publisherId) return
      if (!event.data?.screen_sharing) {
        if (watchedRemoteScreenPeerIdsRef.current.has(publisherId)) ended.add(publisherId)
      } else if (ended.delete(publisherId) && watchedRemoteScreenPeerIdsRef.current.has(publisherId)) {
        send('SetScreenShareWatching', { publisher_user_id: publisherId, watching: true })
      }
    })
  }, [send, subscribe])

  // ── WS reconnect → re-sync voice state with backend ──
  // When the WebSocket drops and reconnects, the backend clears our voice_sessions
  // entry (disconnect cleanup). The LiveKit Room may still be alive. We must
  // re-send JoinVoice + SetVoiceControl so other users see us again.
  useEffect(() => {
    const unsub = onReconnect(() => {
      outageEndedAtRef.current = Date.now()
      const channelId = joinedChannelIdRef.current
      if (channelId && callToReturnToRef.current === channelId && roomRef.current?.state === ConnectionState.Connected) {
        returnToCall(channelId)
      } else {
        reportCallToServer()
      }
    })
    return unsub
  }, [onReconnect, reportCallToServer, returnToCall])

  const state: UseLiveKitVoiceState = {
    joinedChannelId,
    isJoining,
    microphoneUnavailable,
    localStream,
    screenStream,
    isScreenSharing: !!screenStream,
    cameraStream,
    cameraFacingMode,
    canSwitchCamera,
    remoteStreams,
    remoteScreenTrackIds,
    watchedRemoteScreenPeerIds,
    stalledRemoteScreenPeerIds,
    loweredRemoteVideos,
    lastJoinMs,
    lastError,
    livekit: {
      roomState,
      participants: participantCount,
      remoteStreams: remoteStreams.size,
    },
    diagnostics: {
      enabled: true,
      voiceMode,
    },
  }

  return {
    state,
    joinVoice,
    moveVoice,
    leaveVoice,
    startScreenShare,
    stopScreenShare,
    setScreenShareQuality,
    startCamera,
    stopCamera,
    switchCamera,
    setVoiceControls,
    enableMicrophone,
    setMemberVoiceControls,
    setRemoteMicrophonePlaybackMuted,
    setRemoteMediaSubscribed,
    setEnlargedCamera,
    retryRemoteScreenShare,
    setStreamWindowPeerId,
    isRemoteParticipantSpeaking,
    playVoiceCue,
    networkProbe,
  }
}
