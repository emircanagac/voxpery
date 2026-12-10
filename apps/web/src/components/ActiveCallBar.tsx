import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { ChevronRight, PhoneOff, Mic, MicOff, Monitor, Volume2, Headphones, HeadphoneOff, SwitchCamera as Video, VideoOff, Wifi } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { isBrowserSupported } from 'livekit-client'
import { COMPACT_LAYOUT_MEDIA_QUERY } from '../layout'
import FloatingScreenShare from './FloatingScreenShare'
import { useNavigate } from 'react-router'
import { useLiveKitVoice } from '../webrtc/useLiveKitVoice'
import { MicrophoneBlockedError } from '../webrtc/microphoneBlocked'
import { SCREEN_SHARE_CAPTURE_READY_EVENT } from '../webrtc/hooks/useLocalMedia'
import { shouldUseLightweightMobileVoicePipeline } from '../webrtc/hooks/useAudioEngine'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useToastStore } from '../stores/toast'
import { applyPreferredAudioOutputDevice, getPreferredMicrophoneStream, VOICE_SETTINGS_CHANGED_EVENT } from '../voiceDevices'
import {
  canOpenDesktopMediaPermissionSettings,
  desktopMediaPermissionRecoveryMessage,
  isMediaPermissionDeniedError,
  openDesktopMediaPermissionSettings,
} from '../desktopMediaPermissions'
import {
  classifyVoiceError,
  formatMetric,
  getVoicePingLevel,
} from '../webrtc/voiceDiagnostics'
import { ROUTES } from '../routes'
import { attachMediaStreamPreview } from '../mediaStreamPreview'
import { resolveAvatarUrl } from '../api'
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
import ModalSurface from './ModalSurface'
import { THEATER_STRIP_TILE, THEATER_STRIP_TILE_MOBILE, fitMediaFrame, fitStageGrid, stageGridStyle, stripVisibleCount, useStageBox, useStageMediaAspects, voiceStageTileSizes } from './voiceStageLayout'
import {
  getStoredGlobalMuteShortcut,
  GLOBAL_MUTE_SHORTCUT_EVENT,
  isEditableShortcutTarget,
  keyboardEventMatchesShortcut,
  muteShortcutConflictsWithPushToTalk,
} from '../globalMuteShortcut'
import { desktopBindingsNeedFocusedHandling } from '../desktopInputListener'
import {
  getRemotePlaybackVolume,
  readRemotePlaybackVolumes,
  REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT,
} from '../webrtc/remotePlaybackVolume'
import VoiceStage, { RemoteVideoTrack, type RemoteMediaPlaceholder } from './VoiceStage'

type VoxperyTrack = VoxperyMediaStreamTrack

interface VoxperyAudioElement extends HTMLAudioElement {
  __voxpery_trackIds?: string
}

interface RemoteAudioPlaybackGraph {
  trackIds: string
  source: MediaStreamAudioSourceNode
  gain: GainNode
  limiter: DynamicsCompressorNode | null
  destination: MediaStreamAudioDestinationNode
}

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
}

type ScreenShareQuality = 'auto' | 'presentation' | 'video' | 'gaming'

function readScreenShareQuality(): ScreenShareQuality {
  const raw = localStorage.getItem('voxpery-settings-screen-share-quality')
  if (raw === 'presentation' || raw === 'video' || raw === 'gaming') return raw
  return 'auto'
}

/** The capture is a whole monitor (`displaySurface: 'monitor'`), not a window or tab. */
function isEntireScreenCapture(track: MediaStreamTrack | null): boolean {
  if (!track || typeof track.getSettings !== 'function') return false
  return track.getSettings().displaySurface === 'monitor'
}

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

function screenShareQualitySummary(mode: ScreenShareQuality) {
  if (mode === 'presentation') return '1080p30 · 4 Mbps · detail'
  if (mode === 'video') return '1080p60 · 8 Mbps · motion'
  if (mode === 'gaming') return '1080p60 · 12 Mbps · high motion'
  return t('Auto uses an adaptive profile up to 1080p60 · 8 Mbps.')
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

export default function ActiveCallBar({ selectedVoiceChannelId, activeChannelId }: ActiveCallBarProps) {
  const navigate = useNavigate()
  const lightweightMobileVoice = useMemo(() => shouldUseLightweightMobileVoicePipeline(), [])
  const desktopRuntime = useMemo(() => isTauri(), [])
  const {
    state,
    joinVoice,
    moveVoice,
    leaveVoice,
    startScreenShare,
    stopScreenShare,
    startCamera,
    stopCamera,
    switchCamera,
    setVoiceControls,
    enableMicrophone,
    setRemoteMicrophonePlaybackMuted,
    setRemoteMediaSubscribed,
    playVoiceCue,
  } = useLiveKitVoice()
  const { user } = useAuthStore()
  const { members, voiceStates, channels, channelsByServerId, servers, setActiveServer, setActiveChannel, voiceSpeakingUserIds, voiceLocalSpeaking, voiceControls, screenShareViewerIdsByPublisherId } = useAppStore(
    useShallow((s) => ({
      members: s.members,
      voiceStates: s.voiceStates,
      channels: s.channels,
      channelsByServerId: s.channelsByServerId,
      servers: s.servers,
      setActiveServer: s.setActiveServer,
      setActiveChannel: s.setActiveChannel,
      voiceSpeakingUserIds: s.voiceSpeakingUserIds,
      voiceLocalSpeaking: s.voiceLocalSpeaking,
      voiceControls: s.voiceControls,
      screenShareViewerIdsByPublisherId: s.screenShareViewerIdsByPublisherId,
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
  const voiceLocation = useMemo(() => {
    const shorten = (value: string, max: number) =>
      value.length <= max ? value : `${value.slice(0, Math.max(1, max - 1))}…`

    const id = state.joinedChannelId ?? selectedVoiceChannelId
    if (!id) return { full: t('Voice'), display: t('Voice') }
    const ch = allKnownChannels.find((c) => c.id === id)
    if (!ch) return { full: t('Voice'), display: t('Voice') }
    const serverName = servers.find((s) => s.id === ch.server_id)?.name ?? t('Server')
    const full = `${serverName} / ${ch.name}`

    return { full, display: shorten(ch.name, 24) }
  }, [state.joinedChannelId, selectedVoiceChannelId, allKnownChannels, servers])
  const goToVoiceChannel = () => {
    const id = state.joinedChannelId ?? selectedVoiceChannelId
    const serverId = id ? allKnownChannels.find((c) => c.id === id)?.server_id ?? null : null
    if (!id || !serverId) return
    setActiveServer(serverId)
    setActiveChannel(id)
    navigate(ROUTES.servers)
  }
  const pushToast = useToastStore((s) => s.pushToast)
  const [joinFailure, setJoinFailure] = useState<{ channelId: string; message: string } | null>(null)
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
  const [blockedAutoJoinChannelId, setBlockedAutoJoinChannelId] = useState<string | null>(null)
  const [showScreenShareConfirm, setShowScreenShareConfirm] = useState(false)
  const [screenShareQuality, setScreenShareQuality] = useState<ScreenShareQuality>(() => readScreenShareQuality())
  const [showCameraConfirm, setShowCameraConfirm] = useState(false)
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
  const stageMediaAspects = useStageMediaAspects(stageElement)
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
  const mutedBeforeListenerRef = useRef<boolean | null>(null)
  const previousJoinedChannelIdRef = useRef<string | null>(null)
  const micTestAutoDeafenedRef = useRef(false)
  const micTestPrevMutedRef = useRef(false)
  const remoteAudioRefsRef = useRef<Map<string, HTMLAudioElement>>(new Map())
  const remoteAudioRetryTimerRef = useRef<Map<string, number>>(new Map())
  const remoteAudioPlaybackAttemptsRef = useRef<Map<string, RemoteAudioPlaybackAttempt>>(new Map())
  const remoteAudioContextRef = useRef<AudioContext | null>(null)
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
  // Keyed by the capture track, not a flag, so each share decides afresh. Sharing the entire screen
  // starts with the preview paused: the preview is on that screen, so it would appear in the share
  // again and again (a mirror) and keep the encoder busy even on a still desktop. A window share,
  // and a share that shows Voxpery on purpose once the preview is shown, keep it.
  const screenTrack = state.screenStream?.getVideoTracks()[0] ?? null
  const screenTrackId = screenTrack?.id ?? null
  const [previewChoice, setPreviewChoice] = useState<{ trackId: string; paused: boolean } | null>(null)
  const userChosePreview = !!screenTrackId && previewChoice?.trackId === screenTrackId
  const isScreenPreviewPaused = !!screenTrackId && (userChosePreview ? !!previewChoice?.paused : isEntireScreenCapture(screenTrack))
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
    graph.destination.disconnect()
    graph.destination.stream.getTracks().forEach((track) => track.stop())
    remotePlaybackGraphsRef.current.delete(playbackKey)
  }, [])

  const getRemoteAudioContext = useCallback((): AudioContext | null => {
    const current = remoteAudioContextRef.current
    if (current && current.state !== 'closed') return current
    const AudioCtor = window.AudioContext
      || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return null
    try {
      const context = new AudioCtor()
      remoteAudioContextRef.current = context
      return context
    } catch {
      return null
    }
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
      lightweightMobileVoice,
      desktopRuntime,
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
      } else {
        gain.connect(destination)
      }
      const graph = { trackIds, source, gain, limiter, destination }
      remotePlaybackGraphsRef.current.set(playbackKey, graph)
      element.srcObject = destination.stream
      element.muted = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
      element.__voxpery_trackIds = trackIds
      if (context.state === 'suspended') void context.resume().catch(() => {})
    } catch {
      element.srcObject = playbackStream
      element.muted = shouldMuteRemoteAudioPlayback(kind, deafenedRef.current)
      element.__voxpery_trackIds = trackIds
    }
  }, [desktopRuntime, disposeRemotePlaybackGraph, getPlaybackVolumeFactor, getRemoteAudioContext, lightweightMobileVoice, parseRemoteAudioPlaybackKey])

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
  }, [])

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
    if (audioContext?.state === 'suspended') void audioContext.resume().catch(() => {})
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
  const remoteVideoTrackEntries = useMemo(() => {
    const entries: Array<{ peerId: string; track: MediaStreamTrack; label: string; kind: RemoteMediaKind }> = []
    for (const [peerId, stream] of remoteEntries) {
      if (!currentVoiceChannelId || voiceStates[resolvePeerVolumeKey(peerId)] !== currentVoiceChannelId) continue
      const tracks = stream
        .getVideoTracks()
        .filter((track) => track.readyState === 'live' && !track.muted)
      for (const track of tracks) {
        // Prefer camera: if track was published as Camera, always show "Camera" (not "Screen share")
        if ('__voxpery_isCamera' in track && (track as VoxperyTrack).__voxpery_isCamera) {
          entries.push({ peerId, track, label: t('Camera'), kind: 'camera' })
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
        entries.push({ peerId, track, label: isScreen ? t('Screen share') : t('Camera'), kind: isScreen ? 'screen' : 'camera' })
      }
    }
    return entries
  }, [currentVoiceChannelId, remoteEntries, resolvePeerVolumeKey, state.remoteScreenTrackIds, voiceStates])
  const activeTheaterStreamKeys = useMemo(() => {
    const keys: string[] = []
    if (state.isScreenSharing && state.screenStream) keys.push('local-screen')
    if (state.cameraStream) keys.push('local-camera')
    for (const { peerId, track, kind } of remoteVideoTrackEntries) {
      if (kind === 'screen' && state.watchedRemoteScreenPeerIds.has(peerId)) {
        keys.push(`screen-${peerId}-${track.id}`)
      } else if (kind === 'camera' && !isRemoteMediaHidden(peerId, 'camera')) {
        keys.push(`camera-${peerId}-${track.id}`)
      }
    }
    return keys
  }, [isRemoteMediaHidden, remoteVideoTrackEntries, state.cameraStream, state.isScreenSharing, state.screenStream, state.watchedRemoteScreenPeerIds])
  const hasTheaterFocus = theaterStreamKey !== null && activeTheaterStreamKeys.includes(theaterStreamKey)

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
    if (theaterStreamKey && !activeTheaterStreamKeys.includes(theaterStreamKey)) {
      setTheaterStreamKey(null)
    }
  }, [activeTheaterStreamKeys, theaterStreamKey])
  const watchedRemoteScreenEntries = useMemo(() => (
    remoteVideoTrackEntries.filter((entry) => (
      entry.kind === 'screen' && state.watchedRemoteScreenPeerIds.has(entry.peerId)
    ))
  ), [remoteVideoTrackEntries, state.watchedRemoteScreenPeerIds])
  const miniPlayerEntry = useMemo(() => {
    if (isViewingVoiceChannel || fullscreenTileKey) return null
    const focused = watchedRemoteScreenEntries.find((entry) => (
      theaterStreamKey === `screen-${entry.peerId}-${entry.track.id}`
    ))
    const candidate = focused ?? watchedRemoteScreenEntries[0]
    if (!candidate) return null
    const key = `screen-${candidate.peerId}-${candidate.track.id}`
    return dismissedMiniPlayerKeys.has(key) ? null : { ...candidate, key }
  }, [dismissedMiniPlayerKeys, fullscreenTileKey, isViewingVoiceChannel, theaterStreamKey, watchedRemoteScreenEntries])

  useEffect(() => {
    const activeKeys = new Set(watchedRemoteScreenEntries.map((entry) => `screen-${entry.peerId}-${entry.track.id}`))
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
          lightweightMobileVoice,
          desktopRuntime,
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
    if (remotePlaybackGraphsRef.current.size === 0) {
      const context = remoteAudioContextRef.current
      if (context?.state === 'running') void context.suspend().catch(() => {})
    }
    applyOutputVolumeToElements(outputVolumeRef.current / 100)
  }, [applyOutputVolumeToElements, attachRemoteAudioPlaybackStream, desktopRuntime, disposeRemotePlaybackGraph, getPlaybackVolumeFactor, lightweightMobileVoice, parseRemoteAudioPlaybackKey, watchedRemoteScreenPeerIds, remoteAudioPlaybackKey, stablePeerIds, remoteAudioTrackCount, ensureRemoteAudioPlayback, state.remoteStreams])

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
      const context = remoteAudioContextRef.current
      remoteAudioContextRef.current = null
      if (context && context.state !== 'closed') void context.close().catch(() => {})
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
              lightweightMobileVoice,
              desktopRuntime,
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
  }, [attachRemoteAudioPlaybackStream, desktopRuntime, ensureRemoteAudioPlayback, getPlaybackVolumeFactor, lightweightMobileVoice, remoteAudioPlaybackKey])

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
  const getScreenShareViewerIds = useCallback((publisherId: string) => (
    (screenShareViewerIdsByPublisherId[publisherId] ?? []).filter((viewerId) => (
      viewerId !== publisherId && voiceStates[viewerId] === currentVoiceChannelId
    ))
  ), [currentVoiceChannelId, screenShareViewerIdsByPublisherId, voiceStates])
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

  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    if (isMobileViewport && showActiveCallBar) {
      root.style.setProperty('--mobile-voice-callbar-offset', '0px')
      return () => {
        root.style.removeProperty('--mobile-voice-callbar-offset')
      }
    }
    root.style.removeProperty('--mobile-voice-callbar-offset')
    return () => {
      root.style.removeProperty('--mobile-voice-callbar-offset')
    }
  }, [isMobileViewport, showActiveCallBar])

  // Auto-join disabled intentionally:
  // voice join/leave should only happen on explicit user action (sidebar confirm or callbar button).

  const joinWithPreflight = useCallback(async (channelId: string, preflightStream?: MediaStream) => {
      if (!channelId) return
      if (state.isJoining || joinPendingRef.current) throw new Error('Another voice connection is already in progress.')
      if (state.joinedChannelId === channelId) return
      joinPendingRef.current = true
      setPreflightPending(true)
      useAppStore.getState().setVoiceJoinFailedChannelId(null)
      const generation = ++joinGenerationRef.current
      const accountId = useAuthStore.getState().user?.id
      const channelContext = useAppStore.getState().activeChannelId
      const isCurrentAttempt = () => generation === joinGenerationRef.current
        && accountId === useAuthStore.getState().user?.id
        && channelContext === useAppStore.getState().activeChannelId
      let micStream: MediaStream | null = preflightStream ?? null
      try {
        if (!isBrowserSupported()) throw new Error('WebRTC voice is not supported by this app runtime. Use a supported browser or update the desktop runtime.')
        if (state.joinedChannelId) {
          setJoinFailure(null)
          await moveVoice(channelId)
          return
        }
        // Without a usable microphone (none, not allowed, or busy) the user still joins and listens.
        let listenOnly: string | null = null
        if (!micStream) {
          try {
            if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is not supported in this browser.')
            micStream = await getPreferredMicrophoneStream()
          } catch (micError) {
            listenOnly = mapMicPreflightError(micError)
            if (!listenOnly) throw micError
          }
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
            // Listener mode forces the microphone off; the user's own choice comes back on leave.
            setMuted((current) => {
              if (mutedBeforeListenerRef.current === null) mutedBeforeListenerRef.current = current
              return true
            })
            setListenOnlyReason(listenOnly)
          }
        }
      } catch (err: unknown) {
        micStream?.getTracks().forEach((t) => t.stop())
        if (isCurrentAttempt()) useAppStore.getState().setVoiceJoinFailedChannelId(channelId)
        const message = mapMicPreflightError(err)
        if (isCurrentAttempt() && message) {
          setJoinFailure({ channelId, message })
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
  }, [joinVoice, mapMicPreflightError, moveVoice, pushToast, state.isJoining, state.joinedChannelId])

  // Cancels a join that is still connecting from the voice channel view, the same way leaving
  // from the call bar does: the new generation keeps the attempt from reporting an error.
  const cancelPendingJoin = useCallback(() => {
    if (!state.isJoining && !joinPendingRef.current) return
    const joiningChannelId = useAppStore.getState().joiningVoiceChannelId
    joinGenerationRef.current++
    setPreflightPending(false)
    micTestAutoDeafenedRef.current = false
    leaveVoice()
    if (joiningChannelId) setBlockedAutoJoinChannelId(joiningChannelId)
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
    ; (window as Window & { __voxperyJoinVoice?: (channelId: string, preflightStream?: MediaStream) => Promise<void> }).__voxperyJoinVoice = joinWithPreflight
    return () => {
      if ((window as Window & { __voxperyJoinVoice?: (channelId: string, preflightStream?: MediaStream) => Promise<void> }).__voxperyJoinVoice === joinWithPreflight) {
        delete (window as Window & { __voxperyJoinVoice?: (channelId: string, preflightStream?: MediaStream) => Promise<void> }).__voxperyJoinVoice
      }
    }
  }, [joinWithPreflight])

  useEffect(() => {
    if (!blockedAutoJoinChannelId) return
    if (selectedVoiceChannelId !== blockedAutoJoinChannelId) {
      queueMicrotask(() => setBlockedAutoJoinChannelId(null))
    }
  }, [blockedAutoJoinChannelId, selectedVoiceChannelId])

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
      mutedBeforeListenerRef.current = null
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

  // Leaving a call joined as a listener gives back the user's own mute choice, so the button and
  // the next join do not stay muted.
  useEffect(() => {
    const wasJoined = !!previousJoinedChannelIdRef.current
    previousJoinedChannelIdRef.current = state.joinedChannelId
    if (!wasJoined || state.joinedChannelId) return
    const restore = mutedBeforeListenerRef.current
    if (restore === null) return
    mutedBeforeListenerRef.current = null
    setListenOnlyReason(null)
    setMuted(restore || deafened)
    setVoiceControls(restore || deafened, deafened, false)
  }, [deafened, setVoiceControls, state.joinedChannelId])

  const toggleMute = useCallback(() => {
    if (state.microphoneUnavailable && state.joinedChannelId) {
      void turnOnMicrophone()
      return
    }
    const stream = localStreamRef.current ?? state.localStream
    if (state.isJoining || deafened || (state.joinedChannelId && !stream)) return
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

  useEffect(() => {
    const onGlobalMuteShortcut = () => {
      if (!muteShortcutConflictsWithPushToTalk(getStoredGlobalMuteShortcut())) toggleMute()
    }
    window.addEventListener(GLOBAL_MUTE_SHORTCUT_EVENT, onGlobalMuteShortcut)
    return () => window.removeEventListener(GLOBAL_MUTE_SHORTCUT_EVENT, onGlobalMuteShortcut)
  }, [toggleMute])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The desktop shell reports the shortcut itself, unless it cannot see keys outside Voxpery.
      if (isTauri() && !desktopBindingsNeedFocusedHandling()) return
      if (event.defaultPrevented || isEditableShortcutTarget(event.target)) return
      const shortcut = getStoredGlobalMuteShortcut()
      if (muteShortcutConflictsWithPushToTalk(shortcut) || !keyboardEventMatchesShortcut(event, shortcut)) return
      event.preventDefault()
      toggleMute()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleMute])

  const handleJoinLeave = async () => {
    if (!selectedVoiceChannelId && !state.joinedChannelId) return
    if (!selectedVoiceChannelId) return
    if (state.isJoining || isInThisChannel) {
      // Leaving while the join is still connecting cancels it: leaveVoice() invalidates the
      // pending connection, and the new generation keeps this attempt from reporting an error.
      if (state.isJoining) {
        joinGenerationRef.current++
        setPreflightPending(false)
      }
      micTestAutoDeafenedRef.current = false
      leaveVoice()
      setBlockedAutoJoinChannelId(selectedVoiceChannelId)
    } else {
      try { await joinWithPreflight(selectedVoiceChannelId) } catch { return }
      micTestAutoDeafenedRef.current = false
      setBlockedAutoJoinChannelId(null)
    }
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

  const handleScreenShare = async () => {
    if (!state.joinedChannelId) return
    if (state.isScreenSharing) {
      stopScreenShare()
      playVoiceCue('screen-stop')
      return
    }
    setScreenShareQuality(readScreenShareQuality())
    setShowScreenShareConfirm(true)
  }

  const confirmScreenShare = async () => {
    setShowScreenShareConfirm(false)
    try {
      localStorage.setItem('voxpery-settings-screen-share-quality', screenShareQuality)
      window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
    } catch {
      void 0
    }
    try {
      await startScreenShare()
      playVoiceCue('screen-start')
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
    if (!showScreenShareConfirm && !showCameraConfirm) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      if (showCameraConfirm) {
        setShowCameraConfirm(false)
        return
      }
      if (showScreenShareConfirm) {
        setShowScreenShareConfirm(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showScreenShareConfirm, showCameraConfirm])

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
  const representedParticipantIds = new Set([
    ...visibleRemoteMediaEntries.map((entry) => resolvePeerVolumeKey(entry.peerId)),
    ...remoteScreenSharePlaceholders.map(resolvePeerVolumeKey),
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
  const showTheaterStrip = hasTheaterFocus && theaterStripVisible
  const stripTile = isMobileViewport ? THEATER_STRIP_TILE_MOBILE : THEATER_STRIP_TILE
  // The strip is a single line; tiles that do not fit are summed up in a "+N" tile.
  const stripTileCount = hasTheaterFocus ? Math.max(0, totalStageTiles - 1) : 0
  const stripShownCount = showTheaterStrip && stageBox
    ? stripVisibleCount(stripTileCount, stageBox.width, stripTile.width, stageBox.gap)
    : stripTileCount
  const stripHiddenCount = showTheaterStrip ? stripTileCount - stripShownCount : 0
  // Screen tiles are keyed 'screen' (local) or by track (remote); focus keys add a prefix.
  const focusedMediaKey = theaterStreamKey === 'local-screen'
    ? 'screen'
    : theaterStreamKey === 'local-camera'
      ? 'camera'
      : theaterStreamKey && /^(screen|camera)-/.test(theaterStreamKey)
        ? theaterStreamKey.slice(theaterStreamKey.indexOf('-') + 1)
        : null
  const focusedMediaAspect = focusedMediaKey ? stageMediaAspects[focusedMediaKey] : undefined
  // Focus view keeps a strip of the other participants under the focused stream, like Discord,
  // and frames the stream at its own aspect so a window or taskbar-less screen is not letterboxed.
  const stageFit = stageBox
    ? fitStageGrid(
      hasTheaterFocus ? 1 : totalStageTiles,
      showTheaterStrip
        ? { ...stageBox, height: Math.max(0, stageBox.height - stripTile.height - stageBox.gap) }
        : stageBox,
      isMobileViewport ? 140 : 180,
      hasTheaterFocus ? focusedMediaAspect : undefined,
    )
    : null
  // In the grid every cell stays 16:9; a screen share shrinks inside its cell to its own aspect.
  const screenTileFrameStyle = (key: string): CSSProperties | undefined => {
    const aspect = stageMediaAspects[key]
    if (hasTheaterFocus || !stageFit || !aspect) return undefined
    const frame = fitMediaFrame(aspect, stageFit.tileWidth, stageFit.tileHeight)
    return { width: `${frame.width}px`, height: `${frame.height}px`, justifySelf: 'center', alignSelf: 'center' }
  }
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
    : stageFit
      ? (() => {
        // Avatar and name of participant tiles grow with the tile (see voiceStageTileSizes).
        const sizes = voiceStageTileSizes(stageFit.tileWidth, stageFit.tileHeight)
        return {
          ...stageGridStyle(stageFit, isMobileViewport),
          '--voice-stage-avatar-size': `${sizes.avatar}px`,
          '--voice-stage-name-size': `${sizes.name}px`,
        } as CSSProperties
      })()
      : { gridTemplateColumns: `repeat(${stageColumns}, minmax(0, 1fr))` }
  const stageDensity = totalStageTiles > 9 ? 'dense' : totalStageTiles > 6 ? 'crowded' : 'standard'
  // Strip tiles come from several lists, so the ones past the strip's line are marked in the DOM.
  useLayoutEffect(() => {
    if (!stageElement) return
    const tiles = Array.from(stageElement.children).filter((child) => (
      !child.classList.contains('is-theater-focused')
      && !child.classList.contains('screen-share-strip-toggle')
      && !child.classList.contains('screen-share-strip-more')
    ))
    tiles.forEach((tile, index) => tile.toggleAttribute('data-strip-overflow', showTheaterStrip && index >= stripShownCount))
  })
  const roomState = state.livekit.roomState
  const roomConnected = roomState === 'connected'
  const roomReconnecting = roomState === 'reconnecting'
  const joiningTargetChannelId = state.isJoining ? selectedVoiceChannelId : null
  const hasActiveVoiceSession = !!(state.joinedChannelId || joiningTargetChannelId)
  const isDisconnectVisualActive = hasActiveVoiceSession
  const isDisconnectPendingVisual = hasActiveVoiceSession && !roomConnected
  const pingLevel = getVoicePingLevel(hasActiveVoiceSession, state.pingMs)
  const pingStateClass =
    pingLevel === 'good'
      ? 'is-good'
      : pingLevel === 'fair'
        ? 'is-mid'
        : pingLevel === 'poor'
          ? 'is-bad'
          : 'is-unknown'
  const pingDisplay = formatMetric(state.pingMs, 'ms', '...')
  // How long the join took stays readable for the call, so slow joins can be reported.
  const joinTimeText = state.joinedChannelId && state.lastJoinMs !== null
    ? ' ' + t('Joined in {{seconds}} s.', { seconds: (state.lastJoinMs / 1000).toFixed(1) })
    : ''
  const pingAriaLabel = !hasActiveVoiceSession
    ? t('Voice ping: not in voice')
    : t('Voice ping: {{ping}}.', { ping: pingDisplay }) + joinTimeText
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
    : showActiveCallBar
      ? micControlLabel
      : t('{{action}}. Applies when you join voice.', { action: deafened ? t('Undeafen to unmute microphone') : micControlLabel })
  const deafenControlLabel = deafened
    ? t('Undeafen')
    : serverDeafened
      ? t('Deafened by server')
      : t('Deafen')
  const cameraControlLabel = state.cameraStream ? t('Turn off camera') : t('Turn on camera')
  const screenShareControlLabel = state.isScreenSharing ? t('Stop sharing') : t('Share screen')
  const disconnectControlLabel = isDisconnectVisualActive ? t('Leave voice channel') : t('Join voice channel')
  const audioControls = (
    <>
      <button
        type="button"
        onClick={toggleMute}
        disabled={state.isJoining || deafened || (!!state.joinedChannelId && !state.localStream)}
        className={`callbar-control-btn audio-control ${muted ? 'is-off' : (serverMuted || serverDeafened) ? 'is-server-off' : ''}`}
        aria-label={micControlLabel}
        aria-pressed={muted}
        title={micControlTitle}
      >
        {(muted || serverMuted || serverDeafened) ? <MicOff size={16} /> : <Mic size={16} />}
      </button>
      <button
        type="button"
        onClick={toggleDeafen}
        disabled={state.isJoining}
        className={`callbar-control-btn audio-control ${deafened ? 'is-off' : serverDeafened ? 'is-server-off' : ''}`}
        aria-label={deafenControlLabel}
        aria-pressed={deafened}
        title={showActiveCallBar ? deafenControlLabel : t('{{deafenControlLabel}}. Applies when you join voice.', { deafenControlLabel })}
      >
        {(deafened || serverDeafened) ? <HeadphoneOff size={16} /> : <Headphones size={16} />}
      </button>
    </>
  )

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

  const screenShareModal = showScreenShareConfirm && (
    <div className="modal-overlay modal-overlay--compact" onClick={() => setShowScreenShareConfirm(false)}>
      <ModalSurface name="Share your screen" className="modal screen-share-confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setShowScreenShareConfirm(false)}>
        <h3>{t('Share your screen')}</h3>
        <p>{t("Only share content you're comfortable with. Everyone in this channel will see your screen.")}</p>
        <p className="screen-share-confirm-hint">{tRich('Sharing a game? Choose {{option}} in the next window: a game or other window that is minimized or behind another one may reach viewers as a black picture.', { option: <strong>{t('Entire Screen')}</strong> })}</p>
        <div className="screen-share-quality-picker">
          <label htmlFor="screen-share-quality-select">{t('Screen share quality')}</label>
          <select id="screen-share-quality-select" className="user-select" value={screenShareQuality} onChange={(e) => setScreenShareQuality(e.target.value as ScreenShareQuality)}>
            <option value="auto">{t('Auto')}</option>
            <option value="presentation">{t('Presentation')}</option>
            <option value="video">{t('Video')}</option>
            <option value="gaming">{t('Gaming')}</option>
          </select>
          <div className="screen-share-quality-summary">{screenShareQualitySummary(screenShareQuality)}</div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setShowScreenShareConfirm(false)}>{t('Cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void confirmScreenShare()}>{t('Share screen')}</button>
        </div>
      </ModalSurface>
    </div>
  )

  const cameraModal = showCameraConfirm && (
    <div className="modal-overlay modal-overlay--compact" onClick={() => setShowCameraConfirm(false)}>
      <ModalSurface name="Turn on camera" className="modal screen-share-confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setShowCameraConfirm(false)}>
        <h3>{t('Turn on camera')}</h3>
        <p>{t("Everyone in this channel will see your camera. Only turn it on if you're comfortable with that.")}</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setShowCameraConfirm(false)}>{t('Cancel')}</button>
          <button type="button" className="btn btn-primary" onClick={() => void confirmCamera()}>{t('Turn on camera')}</button>
        </div>
      </ModalSurface>
    </div>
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
            onClick={() => { void joinWithPreflight(joinFailure.channelId).catch(() => {}) }}>{t('Try again')}</button>
          {canOpenDesktopMediaPermissionSettings() && <button type="button" className="btn btn-secondary"
            onClick={() => void openDesktopMediaPermissionSettings('microphone')}>{t('Open settings')}</button>}
          <button type="button" className="btn btn-secondary" onClick={() => { joinGenerationRef.current++; setJoinFailure(null); setPreflightPending(false) }}>{t('Cancel')}</button>
        </div>
      </section>}
      {!showActiveCallBar && (
        <div className="callbar-wrap">
          <div className="callbar-frame callbar-idle" role="group" aria-label={t('Voice preferences')}>
            <div className="callbar-status callbar-idle-status"><span className="active-call-title">{t('Not in voice')}</span></div>
            <div className="callbar-controls-center">{audioControls}</div>
          </div>
        </div>
      )}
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
      {typeof document !== 'undefined' && createPortal(screenShareModal, document.body)}
      {typeof document !== 'undefined' && createPortal(cameraModal, document.body)}
      {showActiveCallBar && (
        <>
          <FloatingScreenShare
            key={currentVoiceChannelId}
            visible={!!miniPlayerEntry}
            owner={miniPlayerEntry ? remoteShareOwner(miniPlayerEntry.peerId) : ''}
            layoutKey={activeChannelId}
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
          </FloatingScreenShare>
          <VoiceStage
            attachCameraPreviewElement={attachCameraPreviewElement}
            attachScreenPreviewElement={attachScreenPreviewElement}
            avatarParticipants={avatarParticipants}
            channelParticipants={channelParticipants}
            deafened={deafened}
            effectiveDeafened={effectiveDeafened}
            fullscreenTileKey={fullscreenTileKey}
            getScreenShareViewerIds={getScreenShareViewerIds}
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
            remoteMediaPlaceholdersToRender={remoteMediaPlaceholdersToRender}
            remoteScreenSharePlaceholders={remoteScreenSharePlaceholders}
            remoteShareOwner={remoteShareOwner}
            remoteVideoTrackEntries={remoteVideoTrackEntries}
            resolvePeerVolumeKey={resolvePeerVolumeKey}
            screenTileFrameStyle={screenTileFrameStyle}
            serverDeafened={serverDeafened}
            serverMuted={serverMuted}
            onPauseScreenPreview={pauseScreenPreview}
            onResumeScreenPreview={resumeScreenPreview}
            setPeerVolumeByUserId={setPeerVolumeByUserId}
            setRemoteMediaHidden={setRemoteMediaHidden}
            setRemoteMediaSubscribed={setRemoteMediaSubscribed}
            setStageElement={setStageElement}
            setTheaterStreamKey={setTheaterStreamKey}
            setTheaterStripVisible={setTheaterStripVisible}
            showLocalFallbackTile={showLocalFallbackTile}
            showTheaterStrip={showTheaterStrip}
            showVoiceStage={showVoiceStage}
            stageColumns={stageColumns}
            stageDensity={stageDensity}
            stageStyle={stageStyle}
            state={state}
            stripHiddenCount={stripHiddenCount}
            theaterStreamKey={theaterStreamKey}
            theaterStripVisible={theaterStripVisible}
            toggleTheaterStream={toggleTheaterStream}
            totalStageTiles={totalStageTiles}
            user={user}
            voiceControls={voiceControls}
            voiceLocalSpeaking={voiceLocalSpeaking}
            voiceSpeakingUserIds={voiceSpeakingUserIds}
            watchedRemoteScreenPeerIds={watchedRemoteScreenPeerIds}
          />
          <div className="callbar-wrap">
            <div className="callbar-frame active-call-bar">
              <RemoteAudioPlaybackLayer
                remoteStreams={state.remoteStreams}
                watchedScreenPeerIds={watchedRemoteScreenPeerIds}
                renderAudioElement={renderRemoteAudioElement}
              />
              <div className="callbar-status">
                <button
                  type="button"
                  className="active-call-title active-call-title-btn"
                  onClick={goToVoiceChannel}
                  title={t('Return to {{full}}', { full: voiceLocation.full })}
                  aria-label={t('Return to {{full}}', { full: voiceLocation.full })}
                >
                  <Volume2 className="active-call-title-icon" size={14} aria-hidden="true" />
                  <span className="active-call-title-label">{voiceLocation.display}</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
              <div className="callbar-controls-center">
                {audioControls}
                <button onClick={handleCamera} disabled={!state.joinedChannelId} className={`callbar-control-btn media-control ${state.cameraStream ? 'is-live' : ''}`} aria-label={cameraControlLabel} title={cameraControlLabel}>
                  {state.cameraStream ? <Video size={16} /> : <VideoOff size={16} />}
                </button>
                {!isMobileViewport && (
                  <button onClick={handleScreenShare} disabled={!state.joinedChannelId} className={`callbar-control-btn media-control ${state.isScreenSharing ? 'is-live' : ''}`} aria-label={screenShareControlLabel} title={screenShareControlLabel}>
                    <Monitor size={16} />
                  </button>
                )}
              </div>
              <div className="callbar-controls-right">
                <span className="callbar-connection-inline">
                  <span className={`callbar-ping-chip ${pingStateClass}`} role="status" aria-label={pingAriaLabel} title={pingAriaLabel}>
                    <span className="callbar-ping-inline-icon" aria-hidden="true">
                      <Wifi size={14} />
                    </span>
                    <span className="callbar-ping-value">{pingDisplay}</span>
                  </span>
                </span>
                <button onClick={handleJoinLeave} className={`callbar-control-btn callbar-control-btn-disconnect danger ${isDisconnectVisualActive ? 'is-live is-disconnect-state' : ''} ${isDisconnectPendingVisual ? 'is-disconnect-pending' : ''}`} aria-label={disconnectControlLabel} title={disconnectControlLabel}>
                  <PhoneOff size={16} style={{ transform: isDisconnectVisualActive ? 'none' : 'rotate(135deg)' }} />
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  )
}
