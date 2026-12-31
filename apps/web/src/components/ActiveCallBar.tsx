import { t } from '../i18n'
import { PhoneOff, Mic, MicOff, Monitor, Headphones, HeadphoneOff, SwitchCamera as Video, VideoOff, Info, ScreenShare, type LucideIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { isBrowserSupported } from 'livekit-client'
import { COMPACT_LAYOUT_MEDIA_QUERY, NARROW_LAYOUT_MEDIA_QUERY } from '../layout'
import FloatingScreenShare from './FloatingScreenShare'
import StreamWindow from './StreamWindow'
import { useStreamWindow } from '../hooks/useStreamWindow'
import { useNavigate } from 'react-router'
import { useLiveKitVoice } from '../webrtc/useLiveKitVoice'
import { MicrophoneBlockedError } from '../webrtc/microphoneBlocked'
import { SCREEN_SHARE_CAPTURE_READY_EVENT } from '../webrtc/hooks/useLocalMedia'
import { useDesktopTrayVoice } from '../hooks/useDesktopTrayVoice'
import { useWindowsShareBar } from '../hooks/useWindowsShareBar'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { usePeopleStore } from '../stores/people'
import { useToastStore } from '../stores/toast'
import {
  applyPreferredAudioOutputDevice,
  getPreferredMicrophoneStream,
  refreshPreferredOutputDevice,
  VOICE_SETTINGS_CHANGED_EVENT,
} from '../voiceDevices'
import {
  canOpenDesktopMediaPermissionSettings,
  desktopMediaPermissionRecoveryMessage,
  isMediaPermissionDeniedError,
  openDesktopMediaPermissionSettings,
} from '../desktopMediaPermissions'
import { classifyVoiceError } from '../webrtc/voiceDiagnostics'
import VoiceNetworkProbe from '../webrtc/VoiceNetworkProbe'
import VoicePlaceButton from './VoicePlaceButton'
import { useCallReconnecting } from '../hooks/useCallReconnecting'
import type { VoiceJoinOptions } from './voiceChannelNavigation'
import { rememberLastVoiceChannelId } from '../voiceRooms'
import { screenShareAudioSupported, screenShareSupported } from '../webrtc/screenShareAudioSupport'
import { ROUTES } from '../routes'
import { attachMediaStreamPreview } from '../mediaStreamPreview'
import { resolveAvatarUrl } from '../api'
import { getSharedAudioContext, holdSharedAudioContext } from '../sharedAudioContext'
import {
  createRemoteAudioKindPlaybackStream,
  remoteMediaVisibilityKey,
  shouldUseDirectRemoteAudioPlayback,
  shouldMuteRemoteAudioPlayback,
  type RemoteAudioKind,
  type RemoteMediaKind,
} from '../webrtc/remoteMediaControls'
import {
  type VoxperyMediaStreamTrack,
} from '../webrtc/livekitVideoAttachment'
import { isTauri } from '../secureStorage'
import { syncDesktopWindowFullscreen } from '../desktopFullscreen'
import { SettingsCards } from './settings/SettingsParts'
import FormDialog, { DialogNote } from './FormDialog'
import ModalSurface from './ModalSurface'
import {
  readScreenShareQuality,
  SCREEN_SHARE_QUALITIES,
  screenShareQualityDetail,
  screenShareQualityLabel,
  storeScreenShareQuality,
  type ScreenShareQuality,
} from '../webrtc/screenShareQuality'
import { THEATER_STRIP_TILE, THEATER_STRIP_TILE_MOBILE, fitPeopleColumns, fitStageGrid, stageGridStyle, stageLastRowStart, stagePersonTile, stripVisibleCount, useStageBox, voiceStageTileSizes } from './voiceStageLayout'
import {
  getStoredVoiceShortcut,
  isEditableShortcutTarget,
  keyboardEventMatchesShortcut,
  shortcutConflictsWithPushToTalk,
  VOICE_SHORTCUT_EVENTS,
  VOICE_TOGGLES,
  type VoiceToggle,
} from '../voiceShortcuts'
import { desktopBindingsNeedFocusedHandling } from '../desktopInputListener'
import {
  getRemotePlaybackVolume,
  readRemotePlaybackVolumes,
  REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT,
  reportVoiceBoostFailed,
} from '../webrtc/remotePlaybackVolume'
import { isBrowserReloadKey } from '../desktopReloadKey'
import VoiceStage, { remoteTheaterKey, remoteTileKey, RemoteVideoTrack, type RemoteMediaPlaceholder, type RemoteVideoTrackEntry } from './VoiceStage'

type VoxperyTrack = VoxperyMediaStreamTrack

interface VoxperyAudioElement extends HTMLAudioElement {
  __voxpery_trackIds?: string
}

interface RemoteAudioPlaybackGraph {
  trackIds: string
  source: MediaStreamAudioSourceNode
  gain: GainNode
  limiter: DynamicsCompressorNode | null
  /** Desktop app: hears what arrives, to notice a webview that gives Web Audio only silence. */
  analyser: AnalyserNode | null
  silentChecks: number
  destination: MediaStreamAudioDestinationNode
  /** Muted. Chromium decodes received voices only while a media element plays one of them; alone, Web Audio gets silence. */
  decoder: HTMLAudioElement
}

/** 0.68 s of sound, so that the checks every 0.5 s miss none of it. */
const VOICE_BOOST_CHECK_SAMPLES = 32_768

type RemoteAudioPlaybackStatus = 'pending' | 'playing' | 'retrying'

interface RemoteAudioPlaybackAttempt {
  element: HTMLAudioElement
  trackIds: string
  status: RemoteAudioPlaybackStatus
}

interface VoxperyHTMLDivElement extends HTMLDivElement {
  _idleTimeout?: ReturnType<typeof setTimeout>
}

type RemoteAudioPlaybackLayerProps = {
  remoteStreams: Map<string, MediaStream>
  watchedScreenPeerIds: Set<string>
  renderAudioElement: (
    peerId: string,
    stream: MediaStream,
    kind: RemoteAudioKind,
    include: boolean,
  ) => ReactNode
}

interface ActiveCallBarProps {
  selectedVoiceChannelId: string | null
  /** Only show the voice stage (participants grid) when user has this channel selected (e.g. clicked voice channel in sidebar). */
  activeChannelId: string | null
  /** Shown in place of the call box while the user is not in voice. */
  idle?: ReactNode
}

type VoiceJoinWindow = Window & { __voxperyJoinVoice?: (channelId: string, options?: VoiceJoinOptions) => Promise<void> }

const THEATER_STRIP_VISIBLE_KEY = 'voxpery-focus-strip-visible'

/** Whether the focus view shows its participant strip; remembered across focuses and reloads. */
function readTheaterStripVisible(): boolean {
  try {
    return localStorage.getItem(THEATER_STRIP_VISIBLE_KEY) !== '0'
  } catch {
    return true
  }
}

function writeTheaterStripVisible(visible: boolean) {
  try {
    localStorage.setItem(THEATER_STRIP_VISIBLE_KEY, visible ? '1' : '0')
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts for this session only.
  }
}

const RemoteAudioPlaybackLayer = memo(function RemoteAudioPlaybackLayer({
  remoteStreams,
  watchedScreenPeerIds,
  renderAudioElement,
}: RemoteAudioPlaybackLayerProps) {
  return (
    <div style={{ display: 'none' }}>
      {Array.from(remoteStreams.entries()).flatMap(([peerId, stream]) => (
        (['mic', 'screen'] as RemoteAudioKind[]).map((kind) => (
          renderAudioElement(peerId, stream, kind, kind === 'mic' || watchedScreenPeerIds.has(peerId))
        ))
      ))}
    </div>
  )
})

/** A control's picture and its name, which is written under it on phones (`active-call-bar--large`). */
function CallControlFace({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <>
      <span className="callbar-control-icon"><Icon size={16} aria-hidden="true" /></span>
      <span className="callbar-control-label" aria-hidden="true">{label}</span>
    </>
  )
}

export default function ActiveCallBar({ selectedVoiceChannelId, activeChannelId, idle }: ActiveCallBarProps) {
  const navigate = useNavigate()
  const desktopRuntime = useMemo(() => isTauri(), [])
  const {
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
    setRemoteMicrophonePlaybackMuted,
    setRemoteMediaSubscribed,
    setEnlargedCamera,
    retryRemoteScreenShare,
    setStreamWindowPeerId,
    isRemoteParticipantSpeaking,
    playVoiceCue,
    networkProbe,
  } = useLiveKitVoice()
  const { user } = useAuthStore()
  const { members, voiceStates, channels, channelsByServerId, servers, setActiveServer, setActiveChannel, voiceControls, screenShareViewerIdsByPublisherId, cameraViewerIdsByPublisherId, joiningVoiceChannelId } = useAppStore(
    useShallow((s) => ({
      members: s.members,
      voiceStates: s.voiceStates,
      channels: s.channels,
      channelsByServerId: s.channelsByServerId,
      servers: s.servers,
      setActiveServer: s.setActiveServer,
      setActiveChannel: s.setActiveChannel,
      voiceControls: s.voiceControls,
      screenShareViewerIdsByPublisherId: s.screenShareViewerIdsByPublisherId,
      cameraViewerIdsByPublisherId: s.cameraViewerIdsByPublisherId,
      joiningVoiceChannelId: s.joiningVoiceChannelId,
    }))
  )
  const allKnownChannels = useMemo(() => {
    const byId = new Map<string, typeof channels[number]>()
    channels.forEach((channel) => byId.set(channel.id, channel))
    Object.values(channelsByServerId).forEach((serverChannels) => {
      serverChannels.forEach((channel) => {
        if (!byId.has(channel.id)) byId.set(channel.id, channel)
      })
    })
    return [...byId.values()]
  }, [channels, channelsByServerId])
  // The channel of the call box: a move to another channel shows its target right away.
  const callChannelId = joiningVoiceChannelId ?? state.joinedChannelId ?? selectedVoiceChannelId
  const callChannel = allKnownChannels.find((channel) => channel.id === callChannelId) ?? null
  const callServer = servers.find((server) => server.id === callChannel?.server_id) ?? null
  const goToVoiceChannel = () => {
    if (!callChannel) return
    setActiveServer(callChannel.server_id)
    setActiveChannel(callChannel.id)
    // On compact layouts the open chat would cover the call.
    if (window.matchMedia(NARROW_LAYOUT_MEDIA_QUERY).matches) useAppStore.getState().setOpenVoiceChat(null)
    // So would the channel list on a phone.
    useAppStore.getState().closeMobileSidebar()
    navigate(ROUTES.servers)
  }
  const pushToast = useToastStore((s) => s.pushToast)
  const [joinFailure, setJoinFailure] = useState<{ channelId: string; options?: VoiceJoinOptions; message: string } | null>(null)
  // Why the user is in voice without a microphone, while the notice is shown.
  const [listenOnlyReason, setListenOnlyReason] = useState<string | null>(null)
  const [enablingMicrophone, setEnablingMicrophone] = useState(false)
  const [preflightPending, setPreflightPending] = useState(false)
  const joinPendingRef = useRef(false)
  const joinGenerationRef = useRef(0)
  useEffect(() => () => { joinGenerationRef.current++ }, [])
  const mapMicPreflightError = useCallback((err: unknown): string | null => {
    const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : ''
    const errMessage = err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message).toLowerCase()
      : ''

    if (isMediaPermissionDeniedError(err, 'microphone')) {
      return desktopMediaPermissionRecoveryMessage('microphone')
    }
    if (errName === 'NotFoundError' || errMessage.includes('device not found') || errMessage.includes('no microphone')) {
      return t('No microphone device detected. Connect a microphone and retry.')
    }
    if (errName === 'NotReadableError' || errMessage.includes('in use by another app')) {
      return t('Microphone is in use by another app. Close other voice apps and retry.')
    }
    if (errMessage.includes('microphone access is not supported')) {
      return t('Microphone capture is not available in this runtime. Update your desktop runtime or use the latest Voxpery desktop build.')
    }
    return null
  }, [])
  const mapCameraError = useCallback((err: unknown): string | null => {
    const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : ''
    const errMessage = err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message).toLowerCase()
      : ''

    if (isMediaPermissionDeniedError(err, 'camera')) {
      return desktopMediaPermissionRecoveryMessage('camera')
    }
    if (errName === 'NotFoundError' || errMessage.includes('no camera') || errMessage.includes('no camera device detected')) {
      return t('No camera device detected. Connect a camera and retry.')
    }
    if (errName === 'NotReadableError' || errMessage.includes('in use by another app') || errMessage.includes('busy') || errMessage.includes('allocate camera video source') || errMessage.includes('allocate videosource')) {
      return t('Camera is busy or unavailable. Close other apps using the camera and retry.')
    }
    if (errMessage.includes('camera access is not supported')) {
      return t('Camera capture is not available in this runtime. Update your desktop runtime or use the latest Voxpery desktop build.')
    }
    return null
  }, [])
  const [muted, setMuted] = useState(false)
  const [deafened, setDeafened] = useState(false)
  const localControl = user?.id ? voiceControls[user.id] : null
  const serverMuted = !!state.joinedChannelId && !!localControl?.serverMuted
  const serverDeafened = !!state.joinedChannelId && !!localControl?.serverDeafened

  const [showCameraConfirm, setShowCameraConfirm] = useState(false)
  /** The quality picked in the dialog that opens before the system's screen picker; null while it is closed. */
  const [screenShareSetupQuality, setScreenShareSetupQuality] = useState<ScreenShareQuality | null>(null)
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false)
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(COMPACT_LAYOUT_MEDIA_QUERY).matches : false
  )
  const lastShownErrorRef = useRef<string | null>(null)
  const OUTPUT_VOL_KEY = 'voxpery-settings-output-volume'
  const DEFAULT_OUTPUT_VOLUME = 80
  const SETTINGS_CHANGED_EVENT = VOICE_SETTINGS_CHANGED_EVENT
  const MIC_TEST_AUTO_DEAFEN_EVENT = 'voxpery-mic-test-auto-deafen'
  const [outputVolume, setOutputVolume] = useState(() =>
    Math.min(100, Math.max(1, Number(localStorage.getItem(OUTPUT_VOL_KEY)) || DEFAULT_OUTPUT_VOLUME))
  )
  const [peerVolumeByUserId, setPeerVolumeByUserId] = useState<Record<string, number>>(
    () => readRemotePlaybackVolumes(),
  )
  const [fullscreenTileKey, setFullscreenTileKey] = useState<string | null>(null)
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null)
  const stageBox = useStageBox(stageElement)
  const [theaterStreamKey, setTheaterStreamKey] = useState<string | null>(null)
  const [theaterStripVisible, setTheaterStripVisible] = useState(readTheaterStripVisible)
  useEffect(() => { writeTheaterStripVisible(theaterStripVisible) }, [theaterStripVisible])
  const [dismissedMiniPlayerKeys, setDismissedMiniPlayerKeys] = useState<Set<string>>(() => new Set())
  const [hiddenRemoteMediaKeys, setHiddenRemoteMediaKeys] = useState<Set<string>>(() => new Set())
  const [remoteMediaPlaceholders, setRemoteMediaPlaceholders] = useState<Map<string, RemoteMediaPlaceholder>>(() => new Map())
  const lastVoiceQualityWarningRef = useRef<string | null>(null)
  useEffect(() => {
    const onFullscreenChange = () => {
      const key = document.fullscreenElement?.getAttribute('data-fullscreen-key')
      setFullscreenTileKey(typeof key === 'string' ? key : null)
      void syncDesktopWindowFullscreen(!!document.fullscreenElement)
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange)
  }, [])
  const toggleTheaterStream = useCallback((streamKey: string) => {
    if (document.fullscreenElement) {
      setTheaterStreamKey(streamKey)
      void document.exitFullscreen?.().catch(() => { })
      return
    }
    setTheaterStreamKey((current) => current === streamKey ? null : streamKey)
  }, [])
  const outputVolumeRef = useRef(outputVolume)
  const deafenedRef = useRef(deafened)
  const prevMutedBeforeDeafenRef = useRef(false)
  /** The mute choice from before a listener join; `null` when no listener mode is active. */
  const mutedBeforeJoinRef = useRef<boolean | null>(null)

  const micTestAutoDeafenedRef = useRef(false)
  const micTestPrevMutedRef = useRef(false)
  const remoteAudioRefsRef = useRef<Map<string, HTMLAudioElement>>(new Map())
  const remoteAudioRetryTimerRef = useRef<Map<string, number>>(new Map())
  const remoteAudioPlaybackAttemptsRef = useRef<Map<string, RemoteAudioPlaybackAttempt>>(new Map())
  const remoteAudioContextRef = useRef<AudioContext | null>(null)
  // Holds the shared AudioContext running while any remote playback graph exists.
  const remotePlaybackHoldRef = useRef<(() => void) | null>(null)
  const remotePlaybackGraphsRef = useRef<Map<string, RemoteAudioPlaybackGraph>>(new Map())
  const localStreamRef = useRef<MediaStream | null>(null)
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null)
  const cameraPreviewCleanupRef = useRef<(() => void) | null>(null)
  const cameraKeepaliveVideoRef = useRef<HTMLVideoElement | null>(null)
  const cameraKeepaliveCleanupRef = useRef<(() => void) | null>(null)
  const screenPreviewVideoRef = useRef<HTMLVideoElement | null>(null)
  const screenPreviewCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    localStreamRef.current = state.localStream
  }, [state.localStream])
  const attachCameraPreviewElement = useCallback((video: HTMLVideoElement | null) => {
    cameraPreviewCleanupRef.current?.()
    cameraPreviewCleanupRef.current = null
    cameraVideoRef.current = video
    if (!video || !state.cameraStream) return
    cameraPreviewCleanupRef.current = attachMediaStreamPreview(video, state.cameraStream)
  }, [state.cameraStream])
  const attachCameraKeepaliveElement = useCallback((video: HTMLVideoElement | null) => {
    cameraKeepaliveCleanupRef.current?.()
    cameraKeepaliveCleanupRef.current = null
    cameraKeepaliveVideoRef.current = video
    if (!video || !state.cameraStream) return
    cameraKeepaliveCleanupRef.current = attachMediaStreamPreview(video, state.cameraStream)
  }, [state.cameraStream])
  // Every share starts with the sharer's own preview off: drawing it costs CPU next to a game, and the
  // preview of an entire screen would appear in the share again and again (a mirror), which keeps the
  // encoder busy even on a still desktop. Keyed by the capture track, so each share starts afresh.
  const screenTrack = state.screenStream?.getVideoTracks()[0] ?? null
  const screenTrackId = screenTrack?.id ?? null
  const [previewChoice, setPreviewChoice] = useState<{ trackId: string; paused: boolean } | null>(null)
  const userChosePreview = !!screenTrackId && previewChoice?.trackId === screenTrackId
  const isScreenPreviewPaused = !!screenTrackId && (!userChosePreview || !!previewChoice?.paused)
  const isScreenPreviewAutoPaused = isScreenPreviewPaused && !userChosePreview
  const pauseScreenPreview = () => {
    if (screenTrackId) setPreviewChoice({ trackId: screenTrackId, paused: true })
  }
  const resumeScreenPreview = () => {
    if (screenTrackId) setPreviewChoice({ trackId: screenTrackId, paused: false })
  }
  const attachScreenPreviewElement = useCallback((video: HTMLVideoElement | null) => {
    screenPreviewCleanupRef.current?.()
    screenPreviewCleanupRef.current = null
    screenPreviewVideoRef.current = video
    if (!video || !state.screenStream) return
    screenPreviewCleanupRef.current = attachMediaStreamPreview(video, state.screenStream)
  }, [state.screenStream])
  useEffect(() => {
    const video = cameraVideoRef.current
    const stream = state.cameraStream
    if (!video || !stream) return
    cameraPreviewCleanupRef.current?.()
    cameraPreviewCleanupRef.current = attachMediaStreamPreview(video, stream)
    return () => {
      cameraPreviewCleanupRef.current?.()
      cameraPreviewCleanupRef.current = null
    }
  }, [state.cameraStream])
  useEffect(() => {
    const video = cameraKeepaliveVideoRef.current
    const stream = state.cameraStream
    if (!video || !stream) return
    cameraKeepaliveCleanupRef.current?.()
    cameraKeepaliveCleanupRef.current = attachMediaStreamPreview(video, stream)
    return () => {
      cameraKeepaliveCleanupRef.current?.()
      cameraKeepaliveCleanupRef.current = null
    }
  }, [state.cameraStream])
  useEffect(() => {
    const video = screenPreviewVideoRef.current
    const stream = state.screenStream
    if (!video || !stream) return
    screenPreviewCleanupRef.current?.()
    screenPreviewCleanupRef.current = attachMediaStreamPreview(video, stream)
    return () => {
      screenPreviewCleanupRef.current?.()
      screenPreviewCleanupRef.current = null
    }
  }, [state.screenStream])
  const resolvePeerVolumeKey = useCallback((peerId: string) => {
    const member = members.find((candidate) => candidate.user_id === peerId)
      ?? members.find((candidate) => candidate.username === peerId)
    return member?.user_id ?? peerId
  }, [members])

  const remoteAudioPlaybackKey = useCallback((peerId: string, kind: RemoteAudioKind) => `${kind}:${peerId}`, [])
  const parseRemoteAudioPlaybackKey = useCallback((playbackKey: string): { peerId: string; kind: RemoteAudioKind } => {
    if (playbackKey.startsWith('screen:')) {
      return { kind: 'screen', peerId: playbackKey.slice('screen:'.length) }
    }
    if (playbackKey.startsWith('mic:')) {
      return { kind: 'mic', peerId: playbackKey.slice('mic:'.length) }
    }
    return { kind: 'mic', peerId: playbackKey }
  }, [])
  const getPlaybackVolumeFactor = useCallback((peerId: string, kind: RemoteAudioKind) => {
    const volumeKey = resolvePeerVolumeKey(peerId)
    return getRemotePlaybackVolume(peerVolumeByUserId, kind === 'screen' ? 'screen' : 'voice', volumeKey) / 100
  }, [peerVolumeByUserId, resolvePeerVolumeKey])

  const disposeRemotePlaybackGraph = useCallback((playbackKey: string) => {
    const graph = remotePlaybackGraphsRef.current.get(playbackKey)
    if (!graph) return
    graph.source.disconnect()
    graph.gain.disconnect()
    graph.limiter?.disconnect()
    graph.analyser?.disconnect()
    graph.destination.disconnect()
    graph.destination.stream.getTracks().forEach((track) => track.stop())
    graph.decoder.srcObject = null
    remotePlaybackGraphsRef.current.delete(playbackKey)
    if (remotePlaybackGraphsRef.current.size === 0) {
      remotePlaybackHoldRef.current?.()
      remotePlaybackHoldRef.current = null
    }
  }, [])

  // Received audio is mixed in the page's one AudioContext (sharedAudioContext.ts).
  const getRemoteAudioContext = useCallback((): AudioContext | null => {
    const context = getSharedAudioContext()
    remoteAudioContextRef.current = context
    return context
  }, [])

  const attachRemoteAudioPlaybackStream = useCallback((
    playbackKey: string,
    kind: RemoteAudioKind,
    playbackStream: MediaStream,
    trackIds: string,
    element: VoxperyAudioElement,
  ) => {
    if (element.__voxpery_trackIds !== trackIds) {
      remoteAudioPlaybackAttemptsRef.current.delete(playbackKey)
      const retryTimer = remoteAudioRetryTimerRef.current.get(playbackKey)
      if (retryTimer != null) {
        window.clearTimeout(retryTimer)
        remoteAudioRetryTimerRef.current.delete(playbackKey)
      }
    }
    const { peerId } = parseRemoteAudioPlaybackKey(playbackKey)
    const playbackVolumeFactor = getPlaybackVolumeFactor(peerId, kind)
    if (shouldUseDirectRemoteAudioPlayback(
      kind,
      playbackStream.getAudioTracks().length,
      playbackVolumeFactor,
    )) {
      disposeRemotePlaybackGraph(playbackKey)
      if (element.srcObject !== playbackStream) element.srcObject = playbackStream
      element.muted = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
      element.__voxpery_trackIds = trackIds
      return
    }

    const current = remotePlaybackGraphsRef.current.get(playbackKey)
    if (current?.trackIds === trackIds) {
      if (element.srcObject !== current.destination.stream) element.srcObject = current.destination.stream
      element.muted = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
      element.__voxpery_trackIds = trackIds
      return
    }

    disposeRemotePlaybackGraph(playbackKey)
    const context = getRemoteAudioContext()
    if (!context) {
      element.srcObject = playbackStream
      element.__voxpery_trackIds = trackIds
      return
    }

    try {
      // Keep every remote source independently playable. If Web Audio cannot be
      // created, the direct MediaStream fallback above remains audible instead
      // of muting every participant behind one shared mixer output.
      const source = context.createMediaStreamSource(playbackStream)
      const gain = context.createGain()
      const destination = context.createMediaStreamDestination()
      const limiter = kind === 'mic' ? context.createDynamicsCompressor() : null
      let analyser: AnalyserNode | null = null
      gain.gain.value = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
        ? 0
        : playbackVolumeFactor
      source.connect(gain)
      if (limiter) {
        limiter.threshold.value = -1
        limiter.knee.value = 0
        limiter.ratio.value = 20
        limiter.attack.value = 0.003
        limiter.release.value = 0.1
        gain.connect(limiter)
        limiter.connect(destination)
        if (desktopRuntime) {
          analyser = context.createAnalyser()
          analyser.fftSize = VOICE_BOOST_CHECK_SAMPLES
          source.connect(analyser)
        }
      } else {
        gain.connect(destination)
      }
      const decoder = new Audio()
      decoder.muted = true
      decoder.srcObject = playbackStream
      void applyPreferredAudioOutputDevice(decoder)
      void decoder.play()?.catch(() => {})
      const graph = { trackIds, source, gain, limiter, analyser, silentChecks: 0, destination, decoder }
      remotePlaybackGraphsRef.current.set(playbackKey, graph)
      remotePlaybackHoldRef.current ??= holdSharedAudioContext().release
      element.srcObject = destination.stream
      element.muted = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
      element.__voxpery_trackIds = trackIds
      if (context.state === 'suspended') void context.resume().catch(() => {})
    } catch {
      element.srcObject = playbackStream
      element.muted = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
      element.__voxpery_trackIds = trackIds
    }
  }, [desktopRuntime, disposeRemotePlaybackGraph, getPlaybackVolumeFactor, getRemoteAudioContext, parseRemoteAudioPlaybackKey])

  // Some desktop webviews gave Web Audio only silence for received voice. While the media server
  // hears a person whose amplified voice is silent here, amplification is given up: every voice
  // plays directly again, at most at 100 %.
  useEffect(() => {
    if (!desktopRuntime || !state.joinedChannelId) return
    const samples = new Float32Array(VOICE_BOOST_CHECK_SAMPLES)
    const timer = window.setInterval(() => {
      for (const [playbackKey, graph] of remotePlaybackGraphsRef.current) {
        if (!graph.analyser) continue
        graph.analyser.getFloatTimeDomainData(samples)
        const silent = graph.source.context.state !== 'running' || samples.every((sample) => sample === 0)
        const { peerId } = parseRemoteAudioPlaybackKey(playbackKey)
        // Pauses between short phrases do not start the count over; only sound that arrives does.
        if (!silent) graph.silentChecks = 0
        else if (isRemoteParticipantSpeaking(peerId)) graph.silentChecks += 1
        if (graph.silentChecks < 3) continue
        reportVoiceBoostFailed()
        return
      }
    }, 500)
    return () => window.clearInterval(timer)
  }, [desktopRuntime, isRemoteParticipantSpeaking, parseRemoteAudioPlaybackKey, state.joinedChannelId])

  const ensureRemoteAudioPlayback = useCallback((
    playbackKey: string,
    el: VoxperyAudioElement,
    force = false,
  ) => {
    const retryTimers = remoteAudioRetryTimerRef.current
    const playbackAttempts = remoteAudioPlaybackAttemptsRef.current
    const clearRetry = () => {
      const t = retryTimers.get(playbackKey)
      if (t != null) {
        window.clearTimeout(t)
        retryTimers.delete(playbackKey)
      }
    }
    const trackIds = el.__voxpery_trackIds ?? ''
    if (!trackIds) {
      clearRetry()
      playbackAttempts.delete(playbackKey)
      return
    }
    const current = playbackAttempts.get(playbackKey)
    const samePlayback = current?.element === el && current.trackIds === trackIds
    if (samePlayback && (current.status !== 'playing' || !force)) return

    clearRetry()
    const playbackAttempt: RemoteAudioPlaybackAttempt = {
      element: el,
      trackIds,
      status: 'pending',
    }
    playbackAttempts.set(playbackKey, playbackAttempt)

    const attempt = () => {
      if (playbackAttempts.get(playbackKey) !== playbackAttempt) return
      // Check if element is still available and not muted/deafened
      if (!el || !el.isConnected) {
        console.warn('[ensureRemoteAudioPlayback] Element not connected for playback', playbackKey)
        clearRetry()
        playbackAttempts.delete(playbackKey)
        return
      }
      const { kind } = parseRemoteAudioPlaybackKey(playbackKey)
      if (el.muted || shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)) {
        clearRetry()
        playbackAttempts.delete(playbackKey)
        return
      }
      if (!el.srcObject) {
        console.warn('[ensureRemoteAudioPlayback] No srcObject for playback', playbackKey)
        clearRetry()
        playbackAttempts.delete(playbackKey)
        return
      }

      playbackAttempt.status = 'pending'
      void applyPreferredAudioOutputDevice(el)
      let p: Promise<void> | undefined
      try {
        p = el.play()
      } catch {
        p = Promise.reject(new Error('Remote audio playback failed'))
      }
      if (!p || typeof p.catch !== 'function') {
        console.warn('[ensureRemoteAudioPlayback] play() did not return a promise for playback', playbackKey)
        clearRetry()
        playbackAttempt.status = 'playing'
        return
      }
      p.then(() => {
        if (playbackAttempts.get(playbackKey) !== playbackAttempt) return
        clearRetry()
        playbackAttempt.status = 'playing'
      }).catch(() => {
        if (playbackAttempts.get(playbackKey) !== playbackAttempt) return
        // Suppress expected "The play() request was interrupted by a new load request" warnings
        // Expected interruptions are retried below without surfacing a noisy console warning.
        clearRetry()
        playbackAttempt.status = 'retrying'
        const retry = window.setTimeout(() => {
          attempt()
        }, 500)
        retryTimers.set(playbackKey, retry)
      })
    }
    attempt()
  }, [parseRemoteAudioPlaybackKey])

  const applyOutputDeviceToElements = useCallback(() => {
    for (const el of remoteAudioRefsRef.current.values()) {
      void applyPreferredAudioOutputDevice(el)
    }
    for (const { decoder } of remotePlaybackGraphsRef.current.values()) void applyPreferredAudioOutputDevice(decoder)
  }, [])

  // The call moves to the default speaker when the chosen one is unplugged, and back when it returns.
  useEffect(() => {
    const mediaDevices = navigator.mediaDevices
    const followDevices = () => {
      void refreshPreferredOutputDevice().then(applyOutputDeviceToElements)
    }
    followDevices()
    mediaDevices?.addEventListener?.('devicechange', followDevices)
    return () => mediaDevices?.removeEventListener?.('devicechange', followDevices)
  }, [applyOutputDeviceToElements])

  const applyOutputVolumeToElements = useCallback((vol: number) => {
    const global = Math.min(1, Math.max(0, vol))
    const isDeafened = deafenedRef.current
    for (const [playbackKey, playbackGraph] of remotePlaybackGraphsRef.current.entries()) {
      const { peerId, kind } = parseRemoteAudioPlaybackKey(playbackKey)
      const peerFactor = getPlaybackVolumeFactor(peerId, kind)
      const target = shouldMuteRemoteAudioPlayback(kind, isDeafened) ? 0 : peerFactor
      const now = playbackGraph.gain.context.currentTime
      playbackGraph.gain.gain.cancelScheduledValues(now)
      if (target === 0) playbackGraph.gain.gain.setValueAtTime(0, now)
      else playbackGraph.gain.gain.setTargetAtTime(target, now, 0.015)
    }
    for (const [playbackKey, el] of remoteAudioRefsRef.current.entries()) {
      try {
        const { peerId, kind } = parseRemoteAudioPlaybackKey(playbackKey)
        const peerFactor = getPlaybackVolumeFactor(peerId, kind)
        const playbackGraph = remotePlaybackGraphsRef.current.get(playbackKey)
        if (playbackGraph) {
          el.volume = global
          el.muted = shouldMuteRemoteAudioPlayback(kind, isDeafened)
        } else {
          el.volume = Math.min(1, Math.max(0, global * peerFactor))
          el.muted = shouldMuteRemoteAudioPlayback(kind, isDeafened)
        }
      } catch {
        // ignore
      }
    }
  }, [getPlaybackVolumeFactor, parseRemoteAudioPlaybackKey])

  const recoverRemoteAudioPlayback = useCallback(() => {
    applyOutputVolumeToElements(outputVolumeRef.current / 100)
    applyOutputDeviceToElements()

    const audioContext = remoteAudioContextRef.current
    if (audioContext?.state === 'suspended' && remotePlaybackGraphsRef.current.size > 0) {
      void audioContext.resume().catch(() => {})
    }
    for (const [playbackKey, element] of remoteAudioRefsRef.current.entries()) {
      const { kind } = parseRemoteAudioPlaybackKey(playbackKey)
      if (shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)) continue
      const stream = element.srcObject
      if (!(stream instanceof MediaStream) || stream.getAudioTracks().length === 0) continue
      ensureRemoteAudioPlayback(playbackKey, element as VoxperyAudioElement, true)
    }
  }, [applyOutputDeviceToElements, applyOutputVolumeToElements, ensureRemoteAudioPlayback, parseRemoteAudioPlaybackKey])

  useEffect(() => {
    const recoverWhenVisible = () => {
      if (document.visibilityState === 'hidden') return
      recoverRemoteAudioPlayback()
    }

    window.addEventListener('focus', recoverRemoteAudioPlayback)
    window.addEventListener('pageshow', recoverRemoteAudioPlayback)
    window.addEventListener(SCREEN_SHARE_CAPTURE_READY_EVENT, recoverRemoteAudioPlayback)
    document.addEventListener('visibilitychange', recoverWhenVisible)
    return () => {
      window.removeEventListener('focus', recoverRemoteAudioPlayback)
      window.removeEventListener('pageshow', recoverRemoteAudioPlayback)
      window.removeEventListener(SCREEN_SHARE_CAPTURE_READY_EVENT, recoverRemoteAudioPlayback)
      document.removeEventListener('visibilitychange', recoverWhenVisible)
    }
  }, [recoverRemoteAudioPlayback])

  useEffect(() => {
    const onSettingsChanged = () => {
      const raw = Math.min(100, Math.max(1, Number(localStorage.getItem(OUTPUT_VOL_KEY)) || DEFAULT_OUTPUT_VOLUME))
      setOutputVolume(raw)
      outputVolumeRef.current = raw
      applyOutputVolumeToElements(raw / 100)
      applyOutputDeviceToElements()
    }
    window.addEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
    return () => window.removeEventListener(SETTINGS_CHANGED_EVENT, onSettingsChanged)
  }, [SETTINGS_CHANGED_EVENT, applyOutputDeviceToElements, applyOutputVolumeToElements])

  useEffect(() => {
    const onPeerVolumeChanged = () => {
      setPeerVolumeByUserId(readRemotePlaybackVolumes())
    }
    window.addEventListener(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT, onPeerVolumeChanged)
    return () => window.removeEventListener(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT, onPeerVolumeChanged)
  }, [])
  const effectiveDeafened = deafened || serverDeafened
  // Playback callbacks can run between a control click and React's next effect.
  // Keep this ref current during render and update it synchronously in controls.
  deafenedRef.current = effectiveDeafened

  useEffect(() => {
    deafenedRef.current = effectiveDeafened
    setRemoteMicrophonePlaybackMuted(effectiveDeafened)
    outputVolumeRef.current = outputVolume
    applyOutputVolumeToElements(outputVolume / 100)
  }, [applyOutputVolumeToElements, effectiveDeafened, outputVolume, peerVolumeByUserId, setRemoteMicrophonePlaybackMuted, state.remoteStreams])

  const remoteEntries = useMemo(() => Array.from(state.remoteStreams.entries()), [state.remoteStreams])
  const stablePeerIds = useMemo(() => {
    const ids = Array.from(state.remoteStreams.keys()).sort()
    return ids.join(',')
  }, [state.remoteStreams])
  const currentVoiceChannelId = state.joinedChannelId
  const isViewingVoiceChannel = activeChannelId === selectedVoiceChannelId
  useEffect(() => {
    setHiddenRemoteMediaKeys(new Set())
    setRemoteMediaPlaceholders(new Map())
    setTheaterStreamKey(null)
    setDismissedMiniPlayerKeys(new Set())
  }, [currentVoiceChannelId])

  const getRemoteMediaKey = useCallback((peerId: string, kind: RemoteMediaKind) => {
    if (!currentVoiceChannelId) return null
    return remoteMediaVisibilityKey(currentVoiceChannelId, peerId, kind)
  }, [currentVoiceChannelId])

  const isRemoteMediaHidden = useCallback((peerId: string, kind: RemoteMediaKind) => {
    const key = getRemoteMediaKey(peerId, kind)
    return !!key && hiddenRemoteMediaKeys.has(key)
  }, [getRemoteMediaKey, hiddenRemoteMediaKeys])

  const setRemoteMediaHidden = useCallback((peerId: string, kind: RemoteMediaKind, hidden: boolean, label?: string) => {
    const key = getRemoteMediaKey(peerId, kind)
    if (!key) return
    setHiddenRemoteMediaKeys((current) => {
      const next = new Set(current)
      if (hidden) next.add(key)
      else next.delete(key)
      return next
    })
    setRemoteMediaPlaceholders((current) => {
      const next = new Map(current)
      if (hidden) {
        next.set(key, {
          key,
          peerId,
          kind,
          label: label ?? (kind === 'screen' ? t('Screen share') : t('Camera')),
        })
      } else {
        next.delete(key)
      }
      return next
    })
  }, [getRemoteMediaKey])

  // Track total audio track count so we re-trigger playback when screen share audio arrives
  const remoteAudioTrackCount = useMemo(() => {
    let count = 0
    for (const stream of state.remoteStreams.values()) {
      count += stream.getAudioTracks().length
    }
    return count
  }, [state.remoteStreams])
  // Voice membership comes from one place, the voice state store: a participant the server has
  // already removed from this channel gets no media tile, even while LiveKit still holds their
  // last frames. LiveKit media is joined onto that membership, never the other way round.
  const remoteVideoTracks = useMemo(() => {
    const entries: RemoteVideoTrackEntry[] = []
    for (const [peerId, stream] of remoteEntries) {
      if (!currentVoiceChannelId || voiceStates[resolvePeerVolumeKey(peerId)] !== currentVoiceChannelId) continue
      const tracks = stream
        .getVideoTracks()
        .filter((track) => track.readyState === 'live')
      for (const track of tracks) {
        // Muted until its first packets arrive. The stage attaches a video element all the same:
        // LiveKit asks for the picture only while an element shows it, so waiting for the picture
        // before creating the element could wait forever.
        const pending = track.muted
        // Prefer camera: if track was published as Camera, always show "Camera" (not "Screen share")
        if ('__voxpery_isCamera' in track && (track as VoxperyTrack).__voxpery_isCamera) {
          entries.push({ peerId, track, label: t('Camera'), kind: 'camera', pending })
          continue
        }
        // Screen share: authoritative set from useLiveKitVoice or property set on subscribe
        let isScreen = state.remoteScreenTrackIds.has(track.id) || !!(track as VoxperyTrack).__voxpery_isScreenShare
        if (!isScreen) {
          const label = (track.label || '').toLowerCase()
          isScreen =
            label.includes('screen') ||
            label.includes('display') ||
            label.includes('window') ||
            label.includes('tab')
        }
        entries.push({ peerId, track, label: isScreen ? t('Screen share') : t('Camera'), kind: isScreen ? 'screen' : 'camera', pending })
      }
    }
    return entries
  }, [currentVoiceChannelId, remoteEntries, resolvePeerVolumeKey, state.remoteScreenTrackIds, voiceStates])
  // A watched stream has a tile from the start; a camera gets one with its first picture.
  const remoteVideoTrackEntries = useMemo(() => (
    remoteVideoTracks.filter((entry) => !entry.pending || entry.kind === 'screen')
  ), [remoteVideoTracks])
  const pendingRemoteCameraTracks = useMemo(() => (
    remoteVideoTracks.filter((entry) => entry.pending && entry.kind === 'camera').map((entry) => entry.track)
  ), [remoteVideoTracks])
  const activeTheaterStreamKeys = useMemo(() => {
    const keys: string[] = []
    if (state.isScreenSharing && state.screenStream) keys.push('local-screen')
    if (state.cameraStream) keys.push('local-camera')
    for (const { peerId, track, kind } of remoteVideoTrackEntries) {
      if (kind === 'screen' && state.watchedRemoteScreenPeerIds.has(peerId)) {
        keys.push(remoteTheaterKey('screen', peerId, track))
      } else if (kind === 'camera' && !isRemoteMediaHidden(peerId, 'camera')) {
        keys.push(remoteTheaterKey('camera', peerId, track))
      }
    }
    return keys
  }, [isRemoteMediaHidden, remoteVideoTrackEntries, state.cameraStream, state.isScreenSharing, state.screenStream, state.watchedRemoteScreenPeerIds])
  const hasTheaterFocus = theaterStreamKey !== null && activeTheaterStreamKeys.includes(theaterStreamKey)
  const enlargedCameraPeerId = isViewingVoiceChannel
    ? remoteVideoTrackEntries.find(({ peerId, track, kind }) => kind === 'camera' && !isRemoteMediaHidden(peerId, 'camera') && (
      fullscreenTileKey ? fullscreenTileKey === remoteTileKey(kind, peerId, track) : theaterStreamKey === remoteTheaterKey(kind, peerId, track)
    ))?.peerId ?? null
    : null
  const enlargedCameraReported = enlargedCameraPeerId && voiceControls[enlargedCameraPeerId]?.cameraOn ? enlargedCameraPeerId : null
  useEffect(() => { setEnlargedCamera(enlargedCameraReported) }, [enlargedCameraReported, setEnlargedCamera])

  // Esc leaves the focus view, unless it belongs to fullscreen, a dialog or a text field.
  useEffect(() => {
    if (!hasTheaterFocus) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.fullscreenElement) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
      setTheaterStreamKey(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasTheaterFocus])

  useEffect(() => {
    if (!theaterStreamKey || activeTheaterStreamKeys.includes(theaterStreamKey)) return
    // A watched stream that is being connected again keeps its focus for when it returns.
    const reconnecting = [...state.watchedRemoteScreenPeerIds].some((peerId) => theaterStreamKey === `screen-${peerId}`)
    if (!reconnecting) setTheaterStreamKey(null)
  }, [activeTheaterStreamKeys, state.watchedRemoteScreenPeerIds, theaterStreamKey])
  const watchedRemoteScreenEntries = useMemo(() => (
    remoteVideoTrackEntries.filter((entry) => (
      entry.kind === 'screen' && state.watchedRemoteScreenPeerIds.has(entry.peerId)
    ))
  ), [remoteVideoTrackEntries, state.watchedRemoteScreenPeerIds])
  const streamWindow = useStreamWindow(state.watchedRemoteScreenPeerIds, setStreamWindowPeerId)
  const streamWindowPeerId = streamWindow.shown?.peerId ?? null
  const streamWindowEntry = remoteVideoTrackEntries.find((entry) => entry.kind === 'screen' && entry.peerId === streamWindowPeerId)
  const streamWindowTitle = (peerId: string) => [remoteShareOwner(peerId), callChannel?.name].filter(Boolean).join(' · ')
  const miniPlayerEntry = useMemo(() => {
    if (isViewingVoiceChannel || fullscreenTileKey) return null
    const entries = watchedRemoteScreenEntries.filter((entry) => entry.peerId !== streamWindowPeerId)
    const focused = entries.find((entry) => (
      theaterStreamKey === remoteTheaterKey('screen', entry.peerId, entry.track)
    ))
    const candidate = focused
      ?? entries.find((entry) => !entry.pending)
      ?? entries[0]
    if (!candidate) return null
    const key = remoteTheaterKey('screen', candidate.peerId, candidate.track)
    return dismissedMiniPlayerKeys.has(key) ? null : { ...candidate, key }
  }, [dismissedMiniPlayerKeys, fullscreenTileKey, isViewingVoiceChannel, streamWindowPeerId, theaterStreamKey, watchedRemoteScreenEntries])

  useEffect(() => {
    const activeKeys = new Set(watchedRemoteScreenEntries.map((entry) => remoteTheaterKey('screen', entry.peerId, entry.track)))
    setDismissedMiniPlayerKeys((current) => {
      const next = new Set([...current].filter((key) => activeKeys.has(key)))
      return next.size === current.size ? current : next
    })
  }, [watchedRemoteScreenEntries])

  useEffect(() => {
    if (isViewingVoiceChannel || !document.fullscreenElement) return
    void document.exitFullscreen().catch(() => {})
  }, [isViewingVoiceChannel])
  const activeRemoteMediaKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const entry of remoteVideoTrackEntries) {
      const key = getRemoteMediaKey(entry.peerId, entry.kind)
      if (key) keys.add(key)
    }
    return keys
  }, [getRemoteMediaKey, remoteVideoTrackEntries])
  const remoteMediaPlaceholdersToRender = useMemo(
    () => Array.from(remoteMediaPlaceholders.values()),
    [remoteMediaPlaceholders],
  )
  const watchedRemoteScreenPeerIds = state.watchedRemoteScreenPeerIds

  useEffect(() => {
    for (const [peerId, stream] of state.remoteStreams.entries()) {
      const entries: Array<{ kind: RemoteAudioKind; include: boolean }> = [
        { kind: 'mic', include: true },
        { kind: 'screen', include: watchedRemoteScreenPeerIds.has(peerId) },
      ]
      for (const { kind, include } of entries) {
        const playbackKey = remoteAudioPlaybackKey(peerId, kind)
        const el = remoteAudioRefsRef.current.get(playbackKey) as VoxperyAudioElement | undefined
        if (!el) continue
        const playbackStream = include ? createRemoteAudioKindPlaybackStream(stream, kind) : new MediaStream()
        const currentTrackIds = playbackStream.getTracks().map(t => t.id).sort().join(',')
        const prevTrackIds = el.__voxpery_trackIds
        const directPlaybackExpected = shouldUseDirectRemoteAudioPlayback(
          kind,
          playbackStream.getAudioTracks().length,
          getPlaybackVolumeFactor(peerId, kind),
        )
        const playbackModeChanged = remotePlaybackGraphsRef.current.has(playbackKey) === directPlaybackExpected
        if (currentTrackIds !== prevTrackIds || playbackModeChanged) {
          attachRemoteAudioPlaybackStream(playbackKey, kind, playbackStream, currentTrackIds, el)
        }
        const playbackGraph = remotePlaybackGraphsRef.current.get(playbackKey)
        const shouldMute = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
        el.muted = shouldMute
        if (playbackGraph) {
          const { peerId: graphPeerId } = parseRemoteAudioPlaybackKey(playbackKey)
          playbackGraph.gain.gain.value = shouldMute ? 0 : getPlaybackVolumeFactor(graphPeerId, kind)
        }
        if (!shouldMute && currentTrackIds) {
          ensureRemoteAudioPlayback(playbackKey, el)
        }
      }
    }
    for (const playbackKey of remotePlaybackGraphsRef.current.keys()) {
      const { peerId } = parseRemoteAudioPlaybackKey(playbackKey)
      if (!state.remoteStreams.has(peerId)) disposeRemotePlaybackGraph(playbackKey)
    }
    applyOutputVolumeToElements(outputVolumeRef.current / 100)
  }, [applyOutputVolumeToElements, attachRemoteAudioPlaybackStream, disposeRemotePlaybackGraph, getPlaybackVolumeFactor, parseRemoteAudioPlaybackKey, watchedRemoteScreenPeerIds, remoteAudioPlaybackKey, stablePeerIds, remoteAudioTrackCount, ensureRemoteAudioPlayback, state.remoteStreams])

  useEffect(() => {
    const retryTimers = remoteAudioRetryTimerRef.current
    const playbackAttempts = remoteAudioPlaybackAttemptsRef.current
    const playbackGraphs = remotePlaybackGraphsRef.current
    return () => {
      for (const t of retryTimers.values()) {
        window.clearTimeout(t)
      }
      retryTimers.clear()
      playbackAttempts.clear()
      for (const playbackKey of playbackGraphs.keys()) {
        disposeRemotePlaybackGraph(playbackKey)
      }
      remoteAudioContextRef.current = null
      remotePlaybackHoldRef.current?.()
      remotePlaybackHoldRef.current = null
    }
  }, [disposeRemotePlaybackGraph])

  const renderRemoteAudioElement = useCallback((
    peerId: string,
    stream: MediaStream,
    kind: RemoteAudioKind,
    include: boolean,
  ) => {
    const playbackKey = remoteAudioPlaybackKey(peerId, kind)
    return (
      <audio
        key={playbackKey}
        data-peer-id={peerId}
        data-remote-audio-kind={kind}
        autoPlay
        playsInline
        ref={(el) => {
          if (el) {
            const audioEl = el as VoxperyAudioElement
            remoteAudioRefsRef.current.set(playbackKey, audioEl)
            const playbackStream = include ? createRemoteAudioKindPlaybackStream(stream, kind) : new MediaStream()
            const currentTrackIds = playbackStream.getTracks().map(t => t.id).sort().join(',')
            const directPlaybackExpected = shouldUseDirectRemoteAudioPlayback(
              kind,
              playbackStream.getAudioTracks().length,
              getPlaybackVolumeFactor(peerId, kind),
            )
            const playbackModeChanged = remotePlaybackGraphsRef.current.has(playbackKey) === directPlaybackExpected
            if (audioEl.__voxpery_trackIds !== currentTrackIds || playbackModeChanged) {
              attachRemoteAudioPlaybackStream(playbackKey, kind, playbackStream, currentTrackIds, audioEl)
            }
            const shouldMute = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
            const peerFactor = getPlaybackVolumeFactor(peerId, kind)
            const playbackGraph = remotePlaybackGraphsRef.current.get(playbackKey)
            if (playbackGraph) {
              playbackGraph.gain.gain.value = shouldMute ? 0 : peerFactor
            }
            const vol = playbackGraph
              ? Math.min(1, Math.max(0, outputVolumeRef.current / 100))
              : Math.min(1, Math.max(0, (outputVolumeRef.current / 100) * peerFactor))
            try { audioEl.volume = vol } catch (e) { console.warn('[ActiveCallBar] Failed to set volume:', e) }
            audioEl.muted = shouldMute
            if (!shouldMute && currentTrackIds) ensureRemoteAudioPlayback(playbackKey, audioEl)
          } else {
            const detachedElement = remoteAudioRefsRef.current.get(playbackKey)
            queueMicrotask(() => {
              // React briefly invokes an old callback ref with null when the
              // same keyed audio node receives a new ref callback. Only tear
              // down playback state after a real DOM detach or replacement.
              if (!detachedElement || detachedElement.isConnected) return
              if (remoteAudioRefsRef.current.get(playbackKey) !== detachedElement) return
              remoteAudioRefsRef.current.delete(playbackKey)
              remoteAudioPlaybackAttemptsRef.current.delete(playbackKey)
              const timer = remoteAudioRetryTimerRef.current.get(playbackKey)
              if (timer != null) {
                window.clearTimeout(timer)
                remoteAudioRetryTimerRef.current.delete(playbackKey)
              }
            })
          }
        }}
      />
    )
  }, [attachRemoteAudioPlaybackStream, ensureRemoteAudioPlayback, getPlaybackVolumeFactor, remoteAudioPlaybackKey])

  const showActiveCallBar = !!(state.joinedChannelId || state.localStream || state.isJoining)
  const channelParticipants = useMemo(() => {
    if (!currentVoiceChannelId) return []
    return members.filter((m) => voiceStates[m.user_id] === currentVoiceChannelId)
  }, [currentVoiceChannelId, members, voiceStates])
  const availableRemoteScreenPeerIds = useMemo(() => (
    channelParticipants
      .filter((participant) => participant.user_id !== user?.id && voiceControls[participant.user_id]?.screenSharing)
      .map((participant) => participant.user_id)
  ), [channelParticipants, user?.id, voiceControls])
  const activeRemoteScreenPeerIds = useMemo(() => new Set(
    remoteVideoTrackEntries
      .filter((entry) => entry.kind === 'screen')
      .map((entry) => entry.peerId),
  ), [remoteVideoTrackEntries])
  const remoteScreenSharePlaceholders = useMemo(() => (
    availableRemoteScreenPeerIds.filter((peerId) => (
      !watchedRemoteScreenPeerIds.has(peerId) || !activeRemoteScreenPeerIds.has(peerId)
    ))
  ), [activeRemoteScreenPeerIds, availableRemoteScreenPeerIds, watchedRemoteScreenPeerIds])
  const getViewerIds = useCallback((kind: RemoteMediaKind, publisherId: string) => (
    ((kind === 'screen' ? screenShareViewerIdsByPublisherId : cameraViewerIdsByPublisherId)[publisherId] ?? []).filter((viewerId) => (
      viewerId !== publisherId && voiceStates[viewerId] === currentVoiceChannelId
    ))
  ), [cameraViewerIdsByPublisherId, currentVoiceChannelId, screenShareViewerIdsByPublisherId, voiceStates])
  useEffect(() => {
    if (remoteMediaPlaceholders.size === 0) return
    const participantIds = new Set(channelParticipants.map((participant) => participant.user_id))
    const staleKeys = new Set<string>()
    for (const placeholder of remoteMediaPlaceholders.values()) {
      const participantId = resolvePeerVolumeKey(placeholder.peerId)
      const control = voiceControls[participantId]
      const mediaStopped = !activeRemoteMediaKeys.has(placeholder.key) && (
        placeholder.kind === 'screen'
          ? control?.screenSharing === false
          : control?.cameraOn === false
      )
      const participantLeft = channelParticipants.length > 0 && !participantIds.has(participantId)
      if (mediaStopped || participantLeft) staleKeys.add(placeholder.key)
    }
    if (staleKeys.size === 0) return
    setRemoteMediaPlaceholders((current) => {
      const next = new Map(current)
      staleKeys.forEach((key) => next.delete(key))
      return next
    })
    setHiddenRemoteMediaKeys((current) => {
      const next = new Set(current)
      staleKeys.forEach((key) => next.delete(key))
      return next
    })
  }, [activeRemoteMediaKeys, channelParticipants, remoteMediaPlaceholders, resolvePeerVolumeKey, voiceControls])

  const isInThisChannel = useMemo(() => {
    return !!selectedVoiceChannelId && state.joinedChannelId === selectedVoiceChannelId
  }, [selectedVoiceChannelId, state.joinedChannelId])
  // Only show the big voice stage when user is actually viewing the voice channel (clicked it in sidebar), not when on General/Social.
  const showVoiceStage =
    isViewingVoiceChannel &&
    isInThisChannel &&
    (channelParticipants.length > 0 || state.isScreenSharing || !!state.cameraStream || remoteVideoTrackEntries.length > 0 || availableRemoteScreenPeerIds.length > 0)

  // On phones the open channel of the call has the screen to itself, and room for large controls.
  const listOpen = useAppStore((s) => s.mobileSidebarPanel !== 'none')
  const largeControls = isMobileViewport && !listOpen && isViewingVoiceChannel && !!activeChannelId
    && (isInThisChannel || state.isJoining)

  const getStageColumns = (tileCount: number) => {
    if (isMobileViewport) {
      if (tileCount <= 2) return 1
      if (tileCount <= 6) return 2
      return 3
    }
    if (tileCount <= 1) return 1
    if (tileCount === 2) return 2
    if (tileCount <= 4) return 2
    if (tileCount <= 9) return 3
    return 4
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = window.matchMedia(COMPACT_LAYOUT_MEDIA_QUERY)
    const sync = () => setIsMobileViewport(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])


  // Auto-join disabled intentionally:
  // voice join/leave should only happen on explicit user action (sidebar confirm or callbar button).

  /** Turns the microphone off for this call only; the user's own choice comes back on leave. */
  const muteForThisCall = useCallback(() => {
    setMuted((current) => {
      if (mutedBeforeJoinRef.current === null) mutedBeforeJoinRef.current = current
      return true
    })
  }, [])

  const joinWithPreflight = useCallback(async (channelId: string, options: VoiceJoinOptions = {}) => {
      if (!channelId) return
      if (state.isJoining || joinPendingRef.current) throw new Error('Another voice connection is already in progress.')
      if (state.joinedChannelId === channelId) return
      joinPendingRef.current = true
      setPreflightPending(true)
      if (options.muted) {
        // Before the microphone opens, so nothing is heard from the first moment on.
        muteForThisCall()
        setVoiceControls(true, deafenedRef.current, false)
      }
      useAppStore.getState().setVoiceJoinFailedChannelId(null)
      const generation = ++joinGenerationRef.current
      const accountId = useAuthStore.getState().user?.id
      const channelContext = useAppStore.getState().activeChannelId
      const isCurrentAttempt = () => generation === joinGenerationRef.current
        && accountId === useAuthStore.getState().user?.id
        && (options.inPlace || channelContext === useAppStore.getState().activeChannelId)
      let micStream = null as MediaStream | null
      try {
        if (!isBrowserSupported()) throw new Error('WebRTC voice is not supported by this app runtime. Use a supported browser or update the desktop runtime.')
        if (state.joinedChannelId) {
          setJoinFailure(null)
          await moveVoice(channelId)
          return
        }
        // Without a usable microphone (none, not allowed, or busy) the user still joins and listens.
        let listenOnly: string | null = null
        try {
          if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is not supported in this browser.')
          micStream = await getPreferredMicrophoneStream()
        } catch (micError) {
          listenOnly = mapMicPreflightError(micError)
          if (!listenOnly) throw micError
        }
        if (!isCurrentAttempt()) {
          micStream?.getTracks().forEach((track) => track.stop())
          if (generation === joinGenerationRef.current) setJoinFailure(null)
          return
        }
        setJoinFailure(null)
        setListenOnlyReason(null)
        await joinVoice(channelId, micStream ? { preflightStream: micStream } : { listenOnly: true })
        if (generation === joinGenerationRef.current) {
          setJoinFailure(null)
          if (listenOnly) {
            muteForThisCall()
            setListenOnlyReason(listenOnly)
          }
        }
      } catch (err: unknown) {
        micStream?.getTracks().forEach((t) => t.stop())
        if (isCurrentAttempt()) useAppStore.getState().setVoiceJoinFailedChannelId(channelId)
        const message = mapMicPreflightError(err)
        if (isCurrentAttempt() && message) {
          setJoinFailure({ channelId, options, message })
        } else if (isCurrentAttempt()) {
          setJoinFailure(null)
          const rawMessage = err instanceof Error ? err.message : t('Failed to join voice')
          // Explicit retries must report failure again; the toast store merges visible duplicates.
          lastShownErrorRef.current = rawMessage
          pushToast(classifyVoiceError(rawMessage))
        } else if (generation === joinGenerationRef.current) {
          setJoinFailure(null)
        }
        throw err // Rethrow LiveKit or connection errors so ChannelSidebar handles them
      } finally {
        joinPendingRef.current = false
        if (generation === joinGenerationRef.current) setPreflightPending(false)
      }
  }, [joinVoice, mapMicPreflightError, moveVoice, muteForThisCall, pushToast, setVoiceControls, state.isJoining, state.joinedChannelId])

  // Cancels a join that is still connecting from the voice channel view, the same way leaving
  // from the call bar does: the new generation keeps the attempt from reporting an error.
  const cancelPendingJoin = useCallback(() => {
    if (!state.isJoining && !joinPendingRef.current) return

    joinGenerationRef.current++
    setPreflightPending(false)
    micTestAutoDeafenedRef.current = false
    leaveVoice()
  }, [leaveVoice, state.isJoining])

  useEffect(() => {
    const voiceWindow = window as Window & { __voxperyCancelVoiceJoin?: () => void }
    voiceWindow.__voxperyCancelVoiceJoin = cancelPendingJoin
    return () => {
      if (voiceWindow.__voxperyCancelVoiceJoin === cancelPendingJoin) delete voiceWindow.__voxperyCancelVoiceJoin
    }
  }, [cancelPendingJoin])

  // Both the sidebar and dock use the same permission/retry path.
  useEffect(() => {
    const voiceWindow = window as VoiceJoinWindow
    voiceWindow.__voxperyJoinVoice = joinWithPreflight
    return () => {
      if (voiceWindow.__voxperyJoinVoice === joinWithPreflight) delete voiceWindow.__voxperyJoinVoice
    }
  }, [joinWithPreflight])

  // The join cards offer the channel used last while nobody is in voice.
  useEffect(() => {
    if (user?.id && state.joinedChannelId) rememberLastVoiceChannelId(user.id, state.joinedChannelId)
  }, [state.joinedChannelId, user?.id])

  useEffect(() => {
    if (!state.lastError) {
      lastShownErrorRef.current = null
      return
    }
    if (state.lastError === lastShownErrorRef.current) return
    lastShownErrorRef.current = state.lastError

    const { level, title, message } = classifyVoiceError(state.lastError)

    pushToast({
      level,
      title,
      message,
    })
  }, [pushToast, state.lastError])

  // Turns the microphone on for a listener without rejoining, and unmutes once it publishes.
  const turnOnMicrophone = useCallback(async () => {
    if (enablingMicrophone) return
    setEnablingMicrophone(true)
    try {
      await enableMicrophone()
      mutedBeforeJoinRef.current = null
      setListenOnlyReason(null)
      setMuted(false)
      setVoiceControls(false, deafened, state.isScreenSharing)
      playVoiceCue('unmute')
    } catch (error) {
      setListenOnlyReason(error instanceof MicrophoneBlockedError
        ? error.message
        : mapMicPreflightError(error) ?? t('The microphone is still unavailable.'))
    } finally {
      setEnablingMicrophone(false)
    }
  }, [deafened, enableMicrophone, enablingMicrophone, mapMicPreflightError, playVoiceCue, setVoiceControls, state.isScreenSharing])

  // Leaving a call joined as a listener or muted, or a failed or cancelled join of that kind, gives
  // back the user's own mute choice, so the next join does not stay muted.
  useEffect(() => {
    if (state.joinedChannelId || state.isJoining || preflightPending) return
    const restore = mutedBeforeJoinRef.current
    if (restore === null) return
    mutedBeforeJoinRef.current = null
    setListenOnlyReason(null)
    setMuted(restore || deafened)
    setVoiceControls(restore || deafened, deafened, false)
  }, [deafened, muted, preflightPending, setVoiceControls, state.isJoining, state.joinedChannelId])

  const toggleMute = useCallback(() => {
    // Without a call there is no button that would show what the shortcut did.
    if (!state.joinedChannelId) return
    if (state.microphoneUnavailable) {
      void turnOnMicrophone()
      return
    }
    const stream = localStreamRef.current ?? state.localStream
    if (state.isJoining || deafened || !stream) return
    mutedBeforeJoinRef.current = null
    const next = !muted
    const shouldMuteTrack = next || deafened || serverMuted || serverDeafened
    for (const t of stream?.getAudioTracks() ?? []) t.enabled = !shouldMuteTrack
    setMuted(next)
    setVoiceControls(next, deafened, state.isScreenSharing)
    playVoiceCue(next ? 'mute' : 'unmute')
  }, [
    deafened,
    muted,
    turnOnMicrophone,
    state.microphoneUnavailable,
    playVoiceCue,
    serverDeafened,
    serverMuted,
    setVoiceControls,
    state.isScreenSharing,
    state.isJoining,
    state.joinedChannelId,
    state.localStream,
  ])

  const leaveCall = () => {
    if (state.isJoining) {
      cancelPendingJoin()
      return
    }
    micTestAutoDeafenedRef.current = false
    leaveVoice()
  }

  const toggleDeafen = () => {
    if (state.isJoining) return
    micTestAutoDeafenedRef.current = false
    const stream = localStreamRef.current ?? state.localStream
    const nextDeafened = !deafened
    const nextEffectiveDeafened = nextDeafened || serverDeafened
    deafenedRef.current = nextEffectiveDeafened
    setRemoteMicrophonePlaybackMuted(nextEffectiveDeafened)
    applyOutputVolumeToElements(outputVolumeRef.current / 100)
    if (nextDeafened) {
      prevMutedBeforeDeafenRef.current = muted
      if (stream) {
        for (const t of stream.getAudioTracks()) t.enabled = false
      }
      setDeafened(true)
      setMuted(true)
      setVoiceControls(true, true, state.isScreenSharing)
    } else {
      const restoreMuted = prevMutedBeforeDeafenRef.current
      if (stream) {
        const shouldMuteTrack = restoreMuted || serverMuted || serverDeafened
        for (const t of stream.getAudioTracks()) t.enabled = !shouldMuteTrack
      }
      setDeafened(false)
      setMuted(restoreMuted)
      setVoiceControls(restoreMuted, false, state.isScreenSharing)
    }
    playVoiceCue(nextDeafened ? 'deafen' : 'undeafen')
  }

  useEffect(() => {
    const onMicTestAutoDeafen = (event: Event) => {
      const customEvent = event as CustomEvent<{ enabled?: boolean }>
      const enabled = !!customEvent.detail?.enabled
      if (!state.joinedChannelId) return
      if (serverDeafened) return
      const stream = localStreamRef.current ?? state.localStream

      if (enabled) {
        if (deafened) return
        deafenedRef.current = true
        setRemoteMicrophonePlaybackMuted(true)
        applyOutputVolumeToElements(outputVolumeRef.current / 100)
        micTestPrevMutedRef.current = muted
        micTestAutoDeafenedRef.current = true
        if (stream) {
          for (const t of stream.getAudioTracks()) t.enabled = false
        }
        setDeafened(true)
        setMuted(true)
        setVoiceControls(true, true, state.isScreenSharing)
        return
      }

      if (!micTestAutoDeafenedRef.current) return
      micTestAutoDeafenedRef.current = false
      const restoreMuted = micTestPrevMutedRef.current
      deafenedRef.current = false
      setRemoteMicrophonePlaybackMuted(false)
      applyOutputVolumeToElements(outputVolumeRef.current / 100)
      if (stream) {
        const shouldMuteTrack = restoreMuted || serverMuted || serverDeafened
        for (const t of stream.getAudioTracks()) t.enabled = !shouldMuteTrack
      }
      setDeafened(false)
      setMuted(restoreMuted)
      setVoiceControls(restoreMuted, false, state.isScreenSharing)
    }

    window.addEventListener(MIC_TEST_AUTO_DEAFEN_EVENT, onMicTestAutoDeafen as EventListener)
    return () => window.removeEventListener(MIC_TEST_AUTO_DEAFEN_EVENT, onMicTestAutoDeafen as EventListener)
  }, [
    deafened,
    applyOutputVolumeToElements,
    muted,
    serverDeafened,
    serverMuted,
    setRemoteMicrophonePlaybackMuted,
    setVoiceControls,
    state.isScreenSharing,
    state.joinedChannelId,
    state.localStream,
  ])

  const stopSharing = () => {
    stopScreenShare()
    playVoiceCue('screen-stop')
  }
  useWindowsShareBar(state.screenStream?.getVideoTracks()[0], stopSharing)
  const ownVoiceMuted = muted || serverMuted || deafened || serverDeafened
  const ownVoiceMuteLocked = serverMuted || serverDeafened || deafened || (!state.localStream && !state.microphoneUnavailable)
  useDesktopTrayVoice(state.joinedChannelId ? {
    channelName: callChannel?.name ?? t('Voice'),
    muted: ownVoiceMuted,
    deafened: deafened || serverDeafened,
    muteLocked: ownVoiceMuteLocked,
    deafenLocked: serverDeafened,
  } : null, { mute: toggleMute, deafen: toggleDeafen, leave: leaveCall })

  const handleScreenShare = async () => {
    if (!state.joinedChannelId) return
    if (state.isScreenSharing) {
      stopSharing()
      return
    }
    // The quality is picked first, then the system's screen and window picker opens.
    setScreenShareSetupQuality(readScreenShareQuality())
  }

  const beginScreenShare = async (quality: ScreenShareQuality) => {
    setScreenShareSetupQuality(null)
    storeScreenShareQuality(quality)
    try {
      await startScreenShare()
      playVoiceCue('screen-start')
      if (!screenShareAudioSupported()) {
        pushToast({
          level: 'info',
          title: t('Screen share has no sound'),
          message: t("This system can't add sound to a screen share. Viewers see your screen without its audio."),
        })
      }
    } catch (e) {
      const permissionDenied = isMediaPermissionDeniedError(e, 'screen')
      const message = permissionDenied
        ? desktopMediaPermissionRecoveryMessage('screen')
        : e instanceof Error
          ? e.message
          : t('Unable to start screen sharing. Check permission and active window selection.')
      pushToast({ level: 'error', title: t('Screen share failed'), message })
    }
  }

  const handleCamera = () => {
    if (!state.joinedChannelId) return
    if (state.cameraStream) {
      stopCamera()
      playVoiceCue('camera-stop')
      return
    }
    setShowCameraConfirm(true)
  }

  const ownVoiceActions = { toggleMute, toggleDeafen, toggleCamera: handleCamera, leave: leaveCall }
  const ownVoiceActionsRef = useRef(ownVoiceActions)
  const canDeafenByKeyRef = useRef(false)
  useEffect(() => {
    ownVoiceActionsRef.current = ownVoiceActions
    canDeafenByKeyRef.current = !!state.joinedChannelId && !serverDeafened
  })
  useEffect(() => {
    const pressed = (toggle: VoiceToggle) => {
      if (shortcutConflictsWithPushToTalk(getStoredVoiceShortcut(toggle))) return
      if (toggle === 'mute') ownVoiceActionsRef.current.toggleMute()
      // Outside voice, or with the sound turned off by the server, nothing would show what the key did.
      else if (canDeafenByKeyRef.current) ownVoiceActionsRef.current.toggleDeafen()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // The desktop shell reports the shortcuts itself, unless it cannot see keys outside Voxpery.
      if (isTauri() && !desktopBindingsNeedFocusedHandling()) return
      // F5 is always taken from the webview on desktop (desktopReloadKey.ts); it can be a shortcut.
      if ((event.defaultPrevented && !isBrowserReloadKey(event)) || isEditableShortcutTarget(event.target)) return
      const toggle = VOICE_TOGGLES.find((entry) => keyboardEventMatchesShortcut(event, getStoredVoiceShortcut(entry)))
      if (!toggle || shortcutConflictsWithPushToTalk(getStoredVoiceShortcut(toggle))) return
      event.preventDefault()
      pressed(toggle)
    }
    const listeners = VOICE_TOGGLES.map((toggle) => [VOICE_SHORTCUT_EVENTS[toggle], () => pressed(toggle)] as const)
    for (const [event, listener] of listeners) window.addEventListener(event, listener)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      for (const [event, listener] of listeners) window.removeEventListener(event, listener)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])
  const ownCameraOn = !!state.cameraStream
  // The viewer's own menu in the channel list shows and changes the same state as this bar.
  useEffect(() => {
    usePeopleStore.setState({
      ownVoice: state.joinedChannelId ? {
        channelId: state.joinedChannelId,
        muted: ownVoiceMuted,
        deafened: deafened || serverDeafened,
        muteLocked: ownVoiceMuteLocked,
        deafenLocked: serverDeafened,
        cameraOn: ownCameraOn,
        toggleMute: () => ownVoiceActionsRef.current.toggleMute(),
        toggleDeafen: () => ownVoiceActionsRef.current.toggleDeafen(),
        toggleCamera: () => ownVoiceActionsRef.current.toggleCamera(),
        leave: () => ownVoiceActionsRef.current.leave(),
      } : null,
    })
  }, [deafened, ownCameraOn, ownVoiceMuteLocked, ownVoiceMuted, serverDeafened, state.joinedChannelId])
  useEffect(() => () => usePeopleStore.setState({ ownVoice: null }), [])

  const handleSwitchCamera = async () => {
    if (isSwitchingCamera || !state.cameraStream || !state.canSwitchCamera) return
    setIsSwitchingCamera(true)
    try {
      await switchCamera()
    } catch (error) {
      const message = mapCameraError(error)
        ?? (error instanceof Error ? error.message : t('Could not switch camera.'))
      pushToast({ level: 'error', title: t('Camera switch failed'), message })
    } finally {
      setIsSwitchingCamera(false)
    }
  }

  useEffect(() => {
    const stream = localStreamRef.current ?? state.localStream
    if (!stream) return
    const shouldMuteTrack = muted || deafened || serverMuted || serverDeafened
    for (const t of stream.getAudioTracks()) t.enabled = !shouldMuteTrack
  }, [deafened, muted, serverDeafened, serverMuted, state.localStream])

  useEffect(() => {
    if (!state.joinedChannelId || state.isScreenSharing) setScreenShareSetupQuality(null)
  }, [state.isScreenSharing, state.joinedChannelId])

  useEffect(() => {
    if (!showCameraConfirm) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setShowCameraConfirm(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showCameraConfirm])

  const confirmCamera = async () => {
    setShowCameraConfirm(false)
    try {
      await startCamera()
      playVoiceCue('camera-start')
    } catch (e) {
      if (isMediaPermissionDeniedError(e, 'camera')) {
        void openDesktopMediaPermissionSettings('camera')
      }
      const message = mapCameraError(e) ?? (e instanceof Error ? e.message : t('Could not access camera. Check permission.'))
      pushToast({ level: 'error', title: t('Camera failed'), message })
    }
  }

  const handleTileMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const tile = e.currentTarget as VoxperyHTMLDivElement
    tile.classList.remove('is-mouse-idle')
    const to = tile._idleTimeout
    if (to) clearTimeout(to)
    tile._idleTimeout = setTimeout(() => {
      tile.classList.add('is-mouse-idle')
    }, 1000)
  }

  const handleTileMouseLeave = (e: React.MouseEvent<HTMLDivElement>) => {
    const tile = e.currentTarget as VoxperyHTMLDivElement
    tile.classList.remove('is-mouse-idle')
    const to = tile._idleTimeout
    if (to) clearTimeout(to)
  }

  const localInitial = (user?.username?.charAt(0) || 'Y').toUpperCase()
  const remoteShareOwner = (peerId: string) => members.find((m) => m.user_id === resolvePeerVolumeKey(peerId))?.username ?? t('User')
  const mediaOwnerAvatar = (peerId: string | null, compact = false) => {
    const owner = peerId ? members.find(member => member.user_id === resolvePeerVolumeKey(peerId)) : user
    const username = owner?.username ?? t('User')
    const avatar = resolveAvatarUrl(owner?.avatar_url)
    return <span className={`voice-stage-media-avatar${compact ? ' voice-stage-media-avatar--compact' : ''}`}>
      {avatar ? <img src={avatar} alt={t('{{username}}\'s profile', { username })} /> : <span aria-label={t('{{username}}\'s profile', { username })}>{username.charAt(0).toUpperCase()}</span>}
    </span>
  }
  const visibleRemoteMediaEntries = remoteVideoTrackEntries.filter((entry) => (
    entry.kind === 'screen'
      ? watchedRemoteScreenPeerIds.has(entry.peerId)
      : !isRemoteMediaHidden(entry.peerId, entry.kind)
  ))
  // A media tile represents its owner; a camera plus a share are two media, not two people.
  // Streams on offer stand large over the people, their owners among them.
  const showStreamOffers = !hasTheaterFocus && remoteScreenSharePlaceholders.length > 0
  const representedParticipantIds = new Set([
    ...visibleRemoteMediaEntries.map((entry) => resolvePeerVolumeKey(entry.peerId)),
    ...(showStreamOffers ? [] : remoteScreenSharePlaceholders.map(resolvePeerVolumeKey)),
    ...remoteMediaPlaceholdersToRender.map((entry) => resolvePeerVolumeKey(entry.peerId)),
  ])
  if (user?.id && (state.cameraStream || (state.isScreenSharing && state.screenStream))) representedParticipantIds.add(user.id)
  const avatarParticipants = channelParticipants.filter((participant) => !representedParticipantIds.has(participant.user_id))
  const localParticipantMissing = !!currentVoiceChannelId && !channelParticipants.some((p) => p.user_id === user?.id)
  const showLocalFallbackTile = localParticipantMissing && !representedParticipantIds.has(user?.id ?? '')
  const localFallbackTileCount = showLocalFallbackTile ? 1 : 0
  const totalStageTiles = avatarParticipants.length
    + localFallbackTileCount
    + (state.isScreenSharing && state.screenStream ? 1 : 0)
    + (state.cameraStream ? 1 : 0)
    + visibleRemoteMediaEntries.length
    + remoteMediaPlaceholdersToRender.length
    + remoteScreenSharePlaceholders.length
  const aloneInChannelId = totalStageTiles === 1
    && (showLocalFallbackTile || avatarParticipants[0]?.user_id === user?.id)
    ? currentVoiceChannelId
    : null
  const showTheaterStrip = hasTheaterFocus && theaterStripVisible
  const stripTile = isMobileViewport ? THEATER_STRIP_TILE_MOBILE : THEATER_STRIP_TILE
  // The strip is a single line; tiles that do not fit are summed up in a "+N" tile.
  const stripTileCount = hasTheaterFocus ? Math.max(0, totalStageTiles - 1) : 0
  const stripShownCount = showTheaterStrip && stageBox
    ? stripVisibleCount(stripTileCount, stageBox.width, stripTile.width, stageBox.gap)
    : stripTileCount
  const stripHiddenCount = showTheaterStrip ? stripTileCount - stripShownCount : 0
  // Focus view keeps a strip of the other participants under the focused stream, like Discord.
  // Every tile, a stream included, is 16:9 in the grid and in focus; a stream of another shape
  // (a 16:10 screen, a narrow window) fits inside its tile with dark bars and is never cropped.
  const shownStreamCount = remoteScreenSharePlaceholders.length
    + visibleRemoteMediaEntries.filter((entry) => entry.kind === 'screen').length
    + (state.isScreenSharing && state.screenStream ? 1 : 0)
  const personTile = stageBox && showStreamOffers ? stagePersonTile(stageBox, isMobileViewport, totalStageTiles - shownStreamCount) : null
  const stageFit = stageBox
    ? (isMobileViewport && !hasTheaterFocus && avatarParticipants.length + localFallbackTileCount === totalStageTiles
      && fitPeopleColumns(totalStageTiles, stageBox)) || fitStageGrid(
      hasTheaterFocus ? 1 : showStreamOffers ? shownStreamCount : totalStageTiles,
      personTile
        // Every tile keeps a gap above it there; more lines of people are scrolled to.
        ? { ...stageBox, height: Math.max(0, stageBox.height - personTile.height - 2 * stageBox.gap) }
        : showTheaterStrip
          ? { ...stageBox, height: Math.max(0, stageBox.height - stripTile.height - stageBox.gap) }
          : stageBox,
      isMobileViewport ? 140 : 180,
    )
    : null
  // Avatar, name and status line of participant tiles follow the tile's size.
  const stageTileSizes = personTile
    ? voiceStageTileSizes(personTile.width, personTile.height)
    : stageFit && !hasTheaterFocus ? voiceStageTileSizes(stageFit.tileWidth, stageFit.tileHeight) : null
  const stageColumns = stageFit && !hasTheaterFocus ? stageFit.columns : getStageColumns(totalStageTiles)
  // Media tiles keep a 16:9 frame; before the stage is measured the grid falls back to equal cells.
  const stageStyle: CSSProperties | undefined = hasTheaterFocus
    ? stageFit
      ? {
        '--stage-tile-width': `${stageFit.tileWidth}px`,
        '--stage-tile-height': `${stageFit.tileHeight}px`,
        '--stage-tile-aspect': `${stageFit.tileWidth} / ${stageFit.tileHeight}`,
      } as CSSProperties
      : undefined
    : stageFit && stageTileSizes
      ? {
        ...(personTile ? {
          '--stage-tile-width': `${stageFit.tileWidth}px`,
          '--stage-tile-height': `${stageFit.tileHeight}px`,
          '--stage-person-width': `${personTile.width}px`,
          '--stage-person-height': `${personTile.height}px`,
        } as CSSProperties : stageGridStyle(stageFit, isMobileViewport)),
        '--voice-stage-avatar-size': `${stageTileSizes.avatar}px`,
        '--voice-stage-name-size': `${stageTileSizes.name}px`,
        '--voice-stage-status-room': `${stageTileSizes.statusRoom}px`,
      } as CSSProperties
      : { gridTemplateColumns: `repeat(${stageColumns}, minmax(0, 1fr))` }
  const stageDensity = totalStageTiles > 9 ? 'dense' : totalStageTiles > 6 ? 'crowded' : 'standard'
  // Tiles come from several lists, so the ones past the strip's line, and the one that starts a
  // centered last row, are marked in the DOM.
  useLayoutEffect(() => {
    if (!stageElement) return
    const tiles = Array.from(stageElement.children).filter((child): child is HTMLElement => (
      child instanceof HTMLElement
      && !child.classList.contains('is-theater-focused')
      && !child.classList.contains('screen-share-strip-toggle')
      && !child.classList.contains('screen-share-strip-more')
      && !child.classList.contains('voice-stage-pending-camera')
      && !child.classList.contains('voice-stage-reconnecting')
    ))
    tiles.forEach((tile, index) => tile.toggleAttribute('data-strip-overflow', showTheaterStrip && index >= stripShownCount))
    // Streams and cameras are shown first (`order: -1` in voice.css).
    const isMedia = (tile: HTMLElement) => Number(tile.classList.contains('voice-stage-share-tile'))
    const shownOrder = [...tiles].sort((a, b) => isMedia(b) - isMedia(a))
    const lastRow = stageFit && !hasTheaterFocus && !showStreamOffers ? stageLastRowStart(tiles.length, stageFit.columns) : null
    shownOrder.forEach((tile, index) => {
      tile.style.gridColumnStart = lastRow?.index === index ? String(lastRow.track) : ''
    })
  })
  const roomState = state.livekit.roomState
  const roomConnected = roomState === 'connected'
  const roomReconnecting = roomState === 'reconnecting'
  const callReconnecting = useCallReconnecting(roomState)
  const hasActiveVoiceSession = !!state.joinedChannelId || state.isJoining
  // How long the join took stays readable for the call, so slow joins can be reported.
  const joinTimeText = state.joinedChannelId && state.lastJoinMs !== null
    ? ' ' + t('Joined in {{seconds}} s.', { seconds: (state.lastJoinMs / 1000).toFixed(1) })
    : ''
  const micControlLabel = muted
    ? t('Unmute microphone')
    : (serverMuted || serverDeafened)
      ? t('Muted by server')
      : t('Mute microphone')
  // In voice without a microphone track the button is disabled; its tooltip says why.
  const micListenOnly = !!state.joinedChannelId && !state.localStream
  const micControlTitle = micListenOnly
    ? state.microphoneUnavailable
      ? t('Microphone unavailable: you joined as a listener. Allow microphone access, then use Turn on microphone.')
      : t('Microphone is starting.')
    : micControlLabel
  const deafenControlLabel = deafened
    ? t('Undeafen')
    : serverDeafened
      ? t('Deafened by server')
      : t('Deafen')
  const cameraControlLabel = state.cameraStream ? t('Turn off camera') : t('Turn on camera')
  const screenShareControlLabel = state.isScreenSharing ? t('Stop sharing') : t('Share screen')


  useEffect(() => {
    if (!hasActiveVoiceSession) {
      lastVoiceQualityWarningRef.current = null
      return
    }

    const warningKey = roomReconnecting ? 'reconnecting' : null
    if (!warningKey || lastVoiceQualityWarningRef.current === warningKey) return
    lastVoiceQualityWarningRef.current = warningKey

    pushToast({
      level: 'info',
      title: t('Voice reconnecting'),
      message: t('Voice is reconnecting. Stay in the channel while Voxpery resyncs.'),
    })
  }, [hasActiveVoiceSession, pushToast, roomReconnecting])

  const cameraModal = showCameraConfirm && (
    <div className="modal-overlay modal-overlay--compact" onClick={() => setShowCameraConfirm(false)}>
      <ModalSurface name={t('Turn on camera')} className="modal screen-share-confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setShowCameraConfirm(false)}>
        <h3>{t('Turn on camera')}</h3>
        <p>{t("Everyone in this channel will see your camera. Only turn it on if you're comfortable with that.")}</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setShowCameraConfirm(false)}>{t('Cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void confirmCamera()}>{t('Turn on camera')}</button>
        </div>
      </ModalSurface>
    </div>
  )

  const screenShareModal = screenShareSetupQuality && (
    <FormDialog
      title={t('Share screen')}
      subtitle={t('Choose what looks best for what you are showing.')}
      submitLabel={t('Choose what to share')}
      submitIcon={<ScreenShare size={16} aria-hidden="true" />}
      onSubmit={() => void beginScreenShare(screenShareSetupQuality)}
      onClose={() => setScreenShareSetupQuality(null)}
    >
      <SettingsCards
        layout="list"
        label={t('Stream quality')}
        value={screenShareSetupQuality}
        options={SCREEN_SHARE_QUALITIES.map((quality) => ({
          value: quality,
          label: screenShareQualityLabel(quality),
          description: screenShareQualityDetail(quality),
          badge: quality === 'auto' ? t('Recommended') : undefined,
        }))}
        onChange={setScreenShareSetupQuality}
      />
      <DialogNote icon={<Info size={15} aria-hidden="true" />}>{t('You can change this while you are sharing.')}</DialogNote>
    </FormDialog>
  )

  return (
    <>
      {listenOnlyReason && state.microphoneUnavailable && <section className="voice-permission-recovery" role="status" aria-label={t('Joined as a listener')}>
        <strong>{t('Joined as a listener')}</strong>
        <p>{t('You can hear everyone, but your microphone is off.')}{' '}{listenOnlyReason}</p>
        <div className="legal-consent-actions">
          <button type="button" className="btn btn-primary" disabled={enablingMicrophone}
            onClick={() => void turnOnMicrophone()}>{enablingMicrophone ? t('Turning on…') : t('Turn on microphone')}</button>
          {canOpenDesktopMediaPermissionSettings() && <button type="button" className="btn btn-secondary"
            onClick={() => void openDesktopMediaPermissionSettings('microphone')}>{t('Open settings')}</button>}
          <button type="button" className="btn btn-secondary" onClick={() => setListenOnlyReason(null)}>{t('Dismiss')}</button>
        </div>
      </section>}
      {joinFailure && <section className="voice-permission-recovery" role="alert" aria-label={t('Microphone access required')}>
        <strong>{t('Microphone access required')}</strong>
        <p>{joinFailure.message}</p>
        <div className="legal-consent-actions">
          <button type="button" className="btn btn-primary" disabled={preflightPending || state.isJoining}
            onClick={() => { void joinWithPreflight(joinFailure.channelId, joinFailure.options).catch(() => {}) }}>{t('Try again')}</button>
          {canOpenDesktopMediaPermissionSettings() && <button type="button" className="btn btn-secondary"
            onClick={() => void openDesktopMediaPermissionSettings('microphone')}>{t('Open settings')}</button>}
          <button type="button" className="btn btn-secondary" onClick={() => { joinGenerationRef.current++; setJoinFailure(null); setPreflightPending(false) }}>{t('Cancel')}</button>
        </div>
      </section>}
      {!showActiveCallBar && idle}
      {state.cameraStream && (
        <video
          ref={attachCameraKeepaliveElement}
          autoPlay
          muted
          playsInline
          aria-hidden="true"
          tabIndex={-1}
          style={{ position: 'fixed', width: 1, height: 1, opacity: 0, pointerEvents: 'none', left: -9999, top: -9999 }}
        />
      )}
      {typeof document !== 'undefined' && createPortal(cameraModal, document.body)}
      {typeof document !== 'undefined' && screenShareModal}
      {networkProbe && <VoiceNetworkProbe {...networkProbe} />}
      {showActiveCallBar && (
        <>
          <FloatingScreenShare
            key={currentVoiceChannelId}
            visible={!!miniPlayerEntry}
            owner={miniPlayerEntry ? remoteShareOwner(miniPlayerEntry.peerId) : ''}
            layoutKey={activeChannelId}
            onOpenWindow={streamWindow.supported ? () => {
              if (miniPlayerEntry) void streamWindow.open(miniPlayerEntry.peerId, streamWindowTitle(miniPlayerEntry.peerId))
            } : undefined}
            onReturn={() => {
              if (!miniPlayerEntry) return
              setDismissedMiniPlayerKeys((current) => {
                const next = new Set(current)
                next.delete(miniPlayerEntry.key)
                return next
              })
              setTheaterStreamKey(miniPlayerEntry.key)
              goToVoiceChannel()
            }}
            onStop={() => {
              if (!miniPlayerEntry) return
              setDismissedMiniPlayerKeys((current) => new Set(current).add(miniPlayerEntry.key))
              setTheaterStreamKey((current) => current === miniPlayerEntry.key ? null : current)
              setRemoteMediaSubscribed(miniPlayerEntry.peerId, 'screen', false)
            }}
          >
            {miniPlayerEntry && <RemoteVideoTrack track={miniPlayerEntry.track} />}
            {miniPlayerEntry?.pending && (
              <span className="voice-stage-picture-notice" role="status">
                <strong>{state.stalledRemoteScreenPeerIds.has(miniPlayerEntry.peerId) ? t('The picture is not arriving') : t('Connecting to stream')}</strong>
              </span>
            )}
          </FloatingScreenShare>
          {streamWindow.shown && (
            <StreamWindow
              opened={streamWindow.shown.opened}
              title={streamWindowTitle(streamWindow.shown.peerId)}
              track={streamWindowEntry?.track ?? null}
              notice={streamWindowEntry && !streamWindowEntry.pending
                ? null
                : state.stalledRemoteScreenPeerIds.has(streamWindow.shown.peerId) ? t('The picture is not arriving') : t('Connecting to stream')}
              onReturn={() => {
                streamWindow.close(true)
                goToVoiceChannel()
              }}
              onStop={() => setRemoteMediaSubscribed(streamWindow.shown!.peerId, 'screen', false)}
            />
          )}
          <VoiceStage
            aloneInChannelId={aloneInChannelId}
            attachCameraPreviewElement={attachCameraPreviewElement}
            attachScreenPreviewElement={attachScreenPreviewElement}
            avatarParticipants={avatarParticipants}
            channelParticipants={channelParticipants}
            deafened={deafened}
            effectiveDeafened={effectiveDeafened}
            fullscreenTileKey={fullscreenTileKey}
            getViewerIds={getViewerIds}
            handleSwitchCamera={handleSwitchCamera}
            handleTileMouseLeave={handleTileMouseLeave}
            handleTileMouseMove={handleTileMouseMove}
            hasTheaterFocus={hasTheaterFocus}
            isMobileViewport={isMobileViewport}
            isRemoteMediaHidden={isRemoteMediaHidden}
            isScreenPreviewPaused={isScreenPreviewPaused}
            isScreenPreviewAutoPaused={isScreenPreviewAutoPaused}
            isSwitchingCamera={isSwitchingCamera}
            localFallbackTileCount={localFallbackTileCount}
            localInitial={localInitial}
            localParticipantMissing={localParticipantMissing}
            mediaOwnerAvatar={mediaOwnerAvatar}
            members={members}
            muted={muted}
            peerVolumeByUserId={peerVolumeByUserId}
            pendingRemoteCameraTracks={pendingRemoteCameraTracks}
            remoteMediaPlaceholdersToRender={remoteMediaPlaceholdersToRender}
            remoteScreenSharePlaceholders={remoteScreenSharePlaceholders}
            remoteShareOwner={remoteShareOwner}
            remoteVideoTrackEntries={remoteVideoTrackEntries}
            resolvePeerVolumeKey={resolvePeerVolumeKey}
            serverDeafened={serverDeafened}
            serverMuted={serverMuted}
            onPauseScreenPreview={pauseScreenPreview}
            onScreenShareQualityChange={setScreenShareQuality}
            onResumeScreenPreview={resumeScreenPreview}
            setPeerVolumeByUserId={setPeerVolumeByUserId}
            setRemoteMediaHidden={setRemoteMediaHidden}
            setRemoteMediaSubscribed={setRemoteMediaSubscribed}
            retryRemoteScreenShare={retryRemoteScreenShare}
            streamWindowPeerId={streamWindowPeerId}
            onOpenStreamWindow={streamWindow.supported ? (peerId) => void streamWindow.open(peerId, streamWindowTitle(peerId)) : undefined}
            onCloseStreamWindow={() => streamWindow.close()}
            setStageElement={setStageElement}
            setTheaterStreamKey={setTheaterStreamKey}
            reconnecting={callReconnecting}
            setTheaterStripVisible={setTheaterStripVisible}
            showLocalFallbackTile={showLocalFallbackTile}
            showStreamOffers={showStreamOffers}
            streamOffersLow={!!stageFit && stageFit.tileHeight < 260}
            showTheaterStrip={showTheaterStrip}
            showVoiceStage={showVoiceStage}
            stageColumns={stageColumns}
            stageDensity={stageDensity}
            stageFitted={!!stageTileSizes}
            stageStatusShown={stageTileSizes?.status ?? true}
            stageStyle={stageStyle}
            state={state}
            stripHiddenCount={stripHiddenCount}
            theaterStreamKey={theaterStreamKey}
            theaterStripVisible={theaterStripVisible}
            toggleTheaterStream={toggleTheaterStream}
            totalStageTiles={totalStageTiles}
            user={user}
            voiceControls={voiceControls}
            watchedRemoteScreenPeerIds={watchedRemoteScreenPeerIds}
          />
            <div className={`callbar-frame active-call-bar${largeControls ? ' active-call-bar--large' : ''}${callReconnecting ? ' active-call-bar--reconnecting' : ''}`} role="group" aria-label={t('Voice call')}>
              <RemoteAudioPlaybackLayer
                remoteStreams={state.remoteStreams}
                watchedScreenPeerIds={watchedRemoteScreenPeerIds}
                renderAudioElement={renderRemoteAudioElement}
              />
              <div className="active-call-place">
                <VoicePlaceButton
                  server={callServer}
                  channelName={callChannel?.name ?? t('Voice')}
                  active={hasActiveVoiceSession}
                  reconnecting={callReconnecting !== null}
                  joinTimeText={joinTimeText}
                  onOpen={goToVoiceChannel}
                />
                {largeControls && (
                  <span className="active-call-people">
                    {channelParticipants.length === 1 ? t('{{count}} person', { count: 1 }) : t('{{count}} people', { count: channelParticipants.length })}
                  </span>
                )}
              </div>
              <div className="callbar-controls">
                <button
                  type="button"
                  onClick={toggleMute}
                  disabled={state.isJoining || deafened || !state.localStream}
                  className={`callbar-control-btn ${muted ? 'is-off' : (serverMuted || serverDeafened) ? 'is-server-off' : ''}`}
                  aria-label={micControlLabel}
                  aria-pressed={muted}
                  title={micControlTitle}
                >
                  <CallControlFace icon={(muted || serverMuted || serverDeafened) ? MicOff : Mic} label={t('Mute')} />
                </button>
                <button
                  type="button"
                  onClick={toggleDeafen}
                  disabled={state.isJoining}
                  className={`callbar-control-btn ${deafened ? 'is-off' : serverDeafened ? 'is-server-off' : ''}`}
                  aria-label={deafenControlLabel}
                  aria-pressed={deafened}
                  title={deafenControlLabel}
                >
                  <CallControlFace icon={(deafened || serverDeafened) ? HeadphoneOff : Headphones} label={t('Deafen')} />
                </button>
                <button type="button" onClick={handleCamera} disabled={!state.joinedChannelId} className={`callbar-control-btn media-control ${state.cameraStream ? 'is-live' : ''}`} aria-label={cameraControlLabel} title={cameraControlLabel}>
                  <CallControlFace icon={state.cameraStream ? Video : VideoOff} label={t('Camera')} />
                </button>
                {screenShareSupported() && (
                  <button type="button" onClick={handleScreenShare} disabled={!state.joinedChannelId} className={`callbar-control-btn media-control ${state.isScreenSharing ? 'is-live' : ''}`} aria-label={screenShareControlLabel} title={screenShareControlLabel}>
                    <CallControlFace icon={Monitor} label={t('Share')} />
                  </button>
                )}
              </div>
              <button type="button" onClick={leaveCall} className={`callbar-control-btn callbar-control-btn-disconnect${roomConnected ? '' : ' is-disconnect-pending'}`} aria-label={t('Leave voice channel')} title={t('Leave voice channel')}>
                <CallControlFace icon={PhoneOff} label={t('Leave')} />
              </button>
            </div>
        </>
      )}
    </>
  )
}
