import { t } from '../i18n'
import type { UseLiveKitVoiceState } from '../webrtc/useLiveKitVoice'
import { attachRemoteVideoElement } from '../webrtc/livekitVideoAttachment'
import type { User } from '../types'
import type { MemberInfo } from '../api/contracts'
import { isScreenShareAudioTrack, isWindowShareTrack, remoteVideoKey, type RemoteMediaKind } from '../webrtc/remoteMediaControls'
import { useEffect, useRef, type CSSProperties, type Dispatch, type JSX, type MouseEvent as ReactMouseEvent, type SetStateAction, type SyntheticEvent } from 'react'
import { ChevronDown, ChevronUp, Eye, EyeOff, HeadphoneOff, MicOff, Volume2, VolumeX, Maximize2, Minimize2, LayoutGrid, PanelsTopLeft, PictureInPicture2, Play, RefreshCw, RotateCw, SwitchCamera as SwitchCameraIcon } from 'lucide-react'
import { voiceStageStatus, type VoiceStageStatus } from './voiceStageLayout'
import VoiceAlone from './VoiceAlone'
import VoiceMediaPreview from './VoiceMediaPreview'
import { resolveAvatarUrl } from '../api'
import StreamPictureNotice, { PausedStreamPreview } from './StreamPictureNotice'
import LoweredQualityNotice from './LoweredQualityNotice'
import ScreenShareQualityMenu from './ScreenShareQualityMenu'
import { screenShareAudioSupported } from '../webrtc/screenShareAudioSupport'
import { VoiceStageCameraRing, VoiceStageParticipantTile } from './VoiceSpeaking'
import { useAppStore } from '../stores/app'
import { openPersonMenu } from '../stores/people'
import { pointerAnchor } from '../menuAnchor'
import type { ScreenShareQuality } from '../webrtc/screenShareQuality'
import { DEFAULT_REMOTE_PLAYBACK_VOLUME, getRemotePlaybackVolume, normalizeRemoteScreenPlaybackVolume, readRemotePlaybackVolumes, readPreviousScreenPlaybackVolume, remotePlaybackVolumeKey, REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT, writePreviousScreenPlaybackVolume, writeRemotePlaybackVolumes } from '../webrtc/remotePlaybackVolume'

export type RemoteMediaPlaceholder = {
  key: string
  peerId: string
  kind: RemoteMediaKind
  label: string
}

export type RemoteVideoTrackEntry = {
  peerId: string
  track: MediaStreamTrack
  label: string
  kind: RemoteMediaKind
  /** No packets have arrived yet. */
  pending: boolean
}

/** Names a remote tile in the focus view. A screen share keeps its name when its track changes. */
// eslint-disable-next-line react-refresh/only-export-components
export function remoteTheaterKey(kind: RemoteMediaKind, peerId: string, track: MediaStreamTrack): string {
  return kind === 'screen' ? `screen-${peerId}` : `camera-${peerId}-${track.id}`
}

/** Names a remote tile in fullscreen (`data-fullscreen-key`). */
// eslint-disable-next-line react-refresh/only-export-components
export function remoteTileKey(kind: RemoteMediaKind, peerId: string, track: MediaStreamTrack): string {
  return kind === 'screen' ? `${peerId}-screen` : `${peerId}-${track.id}`
}

/** An enlarged portrait camera is shown whole (voice.css); a phone turned in the hand reports its new shape here. */
function markPortraitVideo(event: SyntheticEvent<HTMLVideoElement>) {
  const { videoWidth, videoHeight } = event.currentTarget
  event.currentTarget.toggleAttribute('data-portrait', videoHeight > videoWidth)
}

/** Double-clicking the focused stream toggles fullscreen, like the fullscreen button. */
function toggleTileFullscreen(event: ReactMouseEvent<HTMLElement>) {
  if ((event.target as HTMLElement).closest('button, input')) return
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => { })
  else void event.currentTarget.requestFullscreen?.().catch(() => { })
}

/** Under a participant's name: muted, deafened or restricted by a moderator; empty otherwise. */
function VoiceStageStatusLine({ status }: { status: VoiceStageStatus | null }) {
  return (
    <div className={`voice-stage-sub${status ? ' voice-stage-status' : ''}`} aria-hidden={status ? undefined : true}>
      {status && (status.kind === 'deafen' ? <HeadphoneOff size={13} aria-hidden /> : <MicOff size={13} aria-hidden />)}
      {status?.label}
    </div>
  )
}

export function RemoteVideoTrack({ track }: { track: MediaStreamTrack }) {
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const element = videoRef.current
    if (!element) return
    return attachRemoteVideoElement(element, track)
  }, [track])

  return <video ref={videoRef} autoPlay muted playsInline onLoadedMetadata={markPortraitVideo} onResize={markPortraitVideo} />
}

/** What a watched stream shows until its picture arrives (webrtc/remoteScreenWatchdog.ts). */
function ConnectingStream({ owner, stalled, onRetry, onStop }: {
  owner: string
  stalled: boolean
  onRetry: () => void
  onStop: () => void
}) {
  return (
    <>
      <div className="voice-stage-hidden-media-title" role="status">
        {stalled ? t('The picture is not arriving') : t('Connecting to stream')}
      </div>
      <div className="voice-stage-hidden-media-sub">
        {stalled ? t('{{owner}} is still sharing. Try again, or stop watching.', { owner }) : owner}
      </div>
      <div className="voice-stage-connecting-actions">
        {stalled && (
          <button type="button" className="voice-stage-hidden-media-show" onClick={onRetry}>
            <RotateCw size={14} aria-hidden="true" />
            {t('Try again')}
          </button>
        )}
        <button type="button" className="voice-stage-hidden-media-show" onClick={onStop}>
          <EyeOff size={14} aria-hidden="true" />
          {t('Stop watching')}
        </button>
      </div>
    </>
  )
}

/** Who watches this stream, or has this camera enlarged. */
function ViewerAvatars({
  viewerIds,
  members,
}: {
  viewerIds: string[]
  members: Array<{ user_id: string; username: string; avatar_url?: string | null }>
}) {
  const viewers = viewerIds
    .map((viewerId) => members.find((member) => member.user_id === viewerId))
    .filter((member): member is { user_id: string; username: string; avatar_url?: string | null } => !!member)
  if (viewers.length === 0) return null

  const visibleViewers = viewers.slice(0, 4)
  const remaining = viewers.length - visibleViewers.length
  const names = viewers.map((viewer) => viewer.username).join(', ')
  return (
    <div className="screen-share-viewers" role="status" aria-label={t('Watching: {{names}}', { names })} title={t('Watching: {{names}}', { names })}>
      <span className="screen-share-viewers-label">{t('Watching')}</span>
      <div className="screen-share-viewers-avatars" aria-hidden="true">
        {visibleViewers.map((viewer) => (
          <span key={viewer.user_id} className="screen-share-viewer-avatar">
            {viewer.avatar_url ? <img src={resolveAvatarUrl(viewer.avatar_url) ?? ''} alt="" /> : viewer.username.charAt(0).toUpperCase()}
          </span>
        ))}
        {remaining > 0 && <span className="screen-share-viewer-avatar screen-share-viewer-avatar--count">+{remaining}</span>}
      </div>
    </div>
  )
}

interface VoiceStageProps {
  /** The channel the user is in with nobody else and without a camera or a share. */
  aloneInChannelId: string | null
  attachCameraPreviewElement: (video: HTMLVideoElement | null) => void
  attachScreenPreviewElement: (video: HTMLVideoElement | null) => void
  avatarParticipants: MemberInfo[]
  channelParticipants: MemberInfo[]
  deafened: boolean
  effectiveDeafened: boolean
  fullscreenTileKey: string | null
  getViewerIds: (kind: RemoteMediaKind, publisherId: string) => string[]
  handleSwitchCamera: () => Promise<void>
  handleTileMouseLeave: (e: React.MouseEvent<HTMLDivElement>) => void
  handleTileMouseMove: (e: React.MouseEvent<HTMLDivElement>) => void
  hasTheaterFocus: boolean
  isMobileViewport: boolean
  isRemoteMediaHidden: (peerId: string, kind: RemoteMediaKind) => boolean
  isScreenPreviewPaused: boolean
  /** Off because every share starts that way, not by the user. */
  isScreenPreviewAutoPaused: boolean
  isSwitchingCamera: boolean
  localFallbackTileCount: 0 | 1
  localInitial: string
  localParticipantMissing: boolean
  mediaOwnerAvatar: (peerId: string | null, compact?: boolean) => JSX.Element
  members: MemberInfo[]
  muted: boolean
  peerVolumeByUserId: Record<string, number>
  /** Cameras without a picture yet: attached unseen, so LiveKit asks for their picture. */
  pendingRemoteCameraTracks: MediaStreamTrack[]
  remoteMediaPlaceholdersToRender: RemoteMediaPlaceholder[]
  remoteScreenSharePlaceholders: string[]
  remoteShareOwner: (peerId: string) => string
  remoteVideoTrackEntries: RemoteVideoTrackEntry[]
  resolvePeerVolumeKey: (peerId: string) => string
  serverDeafened: boolean
  serverMuted: boolean
  onPauseScreenPreview: () => void
  onResumeScreenPreview: () => void
  onScreenShareQualityChange: (quality: ScreenShareQuality) => void | Promise<void>
  setPeerVolumeByUserId: Dispatch<SetStateAction<Record<string, number>>>
  setRemoteMediaHidden: (peerId: string, kind: RemoteMediaKind, hidden: boolean, label?: string) => void
  setRemoteMediaSubscribed: (peerId: string, kind: RemoteMediaKind, subscribed: boolean) => void
  retryRemoteScreenShare: (peerId: string) => void
  /** Whose stream is shown in its own window instead of here. */
  streamWindowPeerId: string | null
  /** Undefined where no window can stay on top of other apps. */
  onOpenStreamWindow?: (peerId: string) => void
  onCloseStreamWindow: () => void
  setStageElement: Dispatch<SetStateAction<HTMLDivElement | null>>
  setTheaterStreamKey: Dispatch<SetStateAction<string | null>>
  /** The call lost its connection: all of it (`media`), or only the line to the voice server. */
  reconnecting: 'media' | 'signal' | null
  setTheaterStripVisible: Dispatch<SetStateAction<boolean>>
  showLocalFallbackTile: boolean
  /** Streams nobody here watches yet stand large over the people. */
  showStreamOffers: boolean
  /** Those cards are too low for a large picture and the line under the title. */
  streamOffersLow: boolean
  showTheaterStrip: boolean
  showVoiceStage: boolean
  stageColumns: number
  stageDensity: "dense" | "crowded" | "standard"
  /** The grid is laid out from the measured stage (stageGridStyle). */
  stageFitted: boolean
  /** The tiles are high enough for a status line under the name. */
  stageStatusShown: boolean
  stageStyle: CSSProperties | undefined
  state: UseLiveKitVoiceState
  stripHiddenCount: number
  theaterStreamKey: string | null
  theaterStripVisible: boolean
  toggleTheaterStream: (streamKey: string) => void
  totalStageTiles: number
  user: User | null
  voiceControls: Record<string, { muted: boolean; deafened: boolean; serverMuted: boolean; serverDeafened: boolean; screenSharing: boolean; cameraOn: boolean; }>
  watchedRemoteScreenPeerIds: Set<string>
}

/** Stays over the stage for as long as the connection is away. */
function ReconnectingNotice({ reconnecting }: Pick<VoiceStageProps, 'reconnecting'>) {
  if (!reconnecting) return null
  return (
    <div className="voice-stage-reconnecting" role="status">
      <RefreshCw size={16} aria-hidden="true" />
      {reconnecting === 'media' ? t('Reconnecting… Others cannot hear you right now.') : t('Reconnecting…')}
    </div>
  )
}

export default function VoiceStage({
  aloneInChannelId,
  attachCameraPreviewElement,
  attachScreenPreviewElement,
  avatarParticipants,
  channelParticipants,
  deafened,
  effectiveDeafened,
  fullscreenTileKey,
  getViewerIds,
  handleSwitchCamera,
  handleTileMouseLeave,
  handleTileMouseMove,
  hasTheaterFocus,
  isMobileViewport,
  isRemoteMediaHidden,
  isScreenPreviewPaused,
  isScreenPreviewAutoPaused,
  isSwitchingCamera,
  localFallbackTileCount,
  localInitial,
  localParticipantMissing,
  mediaOwnerAvatar,
  members,
  muted,
  peerVolumeByUserId,
  pendingRemoteCameraTracks,
  remoteMediaPlaceholdersToRender,
  remoteScreenSharePlaceholders,
  remoteShareOwner,
  remoteVideoTrackEntries,
  resolvePeerVolumeKey,
  serverDeafened,
  serverMuted,
  onPauseScreenPreview,
  onResumeScreenPreview,
  onScreenShareQualityChange,
  setPeerVolumeByUserId,
  setRemoteMediaHidden,
  setRemoteMediaSubscribed,
  retryRemoteScreenShare,
  streamWindowPeerId,
  onOpenStreamWindow,
  onCloseStreamWindow,
  setStageElement,
  setTheaterStreamKey,
  reconnecting,
  setTheaterStripVisible,
  showLocalFallbackTile,
  showStreamOffers,
  streamOffersLow,
  showTheaterStrip,
  showVoiceStage,
  stageColumns,
  stageDensity,
  stageFitted,
  stageStatusShown,
  stageStyle,
  state,
  stripHiddenCount,
  theaterStreamKey,
  theaterStripVisible,
  toggleTheaterStream,
  totalStageTiles,
  user,
  voiceControls,
  watchedRemoteScreenPeerIds,
}: VoiceStageProps) {
  /** A right-click on a person, their camera or their stream opens the menu of that person. */
  const openTilePersonMenu = (event: ReactMouseEvent<HTMLElement>) => {
    const personId = (event.target as HTMLElement).closest<HTMLElement>('[data-person-id]')?.dataset.personId
    const person = channelParticipants.find((participant) => participant.user_id === personId)
    if (!person) return
    event.preventDefault()
    const { activeServerId, voiceStateServerIds } = useAppStore.getState()
    openPersonMenu({ ...person, role: '' }, { serverId: voiceStateServerIds[person.user_id] ?? activeServerId, inVoice: true }, pointerAnchor(event))
  }

  if (showVoiceStage && aloneInChannelId) {
    return (
      <div
        ref={setStageElement}
        className="screen-share-stage screen-share-stage--alone"
        data-participant-count={1}
        data-reconnecting={reconnecting ?? undefined}
        onContextMenu={openTilePersonMenu}
      >
        <ReconnectingNotice reconnecting={reconnecting} />
        <VoiceAlone channelId={aloneInChannelId}>
          <VoiceStageParticipantTile
            userId={user?.id}
            isLocal
            quiet={muted || deafened || serverMuted || serverDeafened}
            avatarUrl={user?.avatar_url}
            initial={localInitial}
            name={user?.username ?? t('You')}
            statusLine={<VoiceStageStatusLine status={voiceStageStatus({ muted, deafened, serverMuted, serverDeafened })} />}
          />
        </VoiceAlone>
      </div>
    )
  }

  return (
    <>
      {showVoiceStage && (
        <div
          ref={setStageElement}
          className={`screen-share-stage${hasTheaterFocus ? ' screen-share-stage--theater' : ''}${showTheaterStrip ? ' screen-share-stage--strip' : ''}${showStreamOffers ? ' screen-share-stage--offers' : stageFitted ? ' screen-share-stage--fitted' : ''}`}
          data-stage-density={stageDensity}
          data-offer-size={showStreamOffers && streamOffersLow ? 'low' : undefined}
          data-stage-status={stageStatusShown ? undefined : 'hidden'}
          data-stage-columns={stageColumns}
          data-participant-count={channelParticipants.length + (localParticipantMissing ? 1 : 0)}
          data-media-tile-count={totalStageTiles - avatarParticipants.length - localFallbackTileCount}
          data-theater-mode={hasTheaterFocus ? 'true' : undefined}
          data-reconnecting={reconnecting ?? undefined}
          style={stageStyle}
          onContextMenu={openTilePersonMenu}
        >
          <ReconnectingNotice reconnecting={reconnecting} />
          {avatarParticipants.map((p) => {
            const isLocal = p.user_id === user?.id
            const participantControl = voiceControls[p.user_id]
            const participantSilenced = !!(
              participantControl?.muted
              || participantControl?.deafened
              || participantControl?.serverMuted
              || participantControl?.serverDeafened
            )
            const status = voiceStageStatus(isLocal ? { muted, deafened, serverMuted, serverDeafened } : participantControl)
            // Speaking is read per tile (VoiceSpeaking.tsx), so a speaking change redraws one tile.
            return (
              <VoiceStageParticipantTile
                key={`participant-${p.user_id}`}
                userId={p.user_id}
                isLocal={isLocal}
                quiet={participantSilenced || (!isLocal && effectiveDeafened)}
                avatarUrl={p.avatar_url}
                initial={(p.username.charAt(0) || '?').toUpperCase()}
                name={p.username}
                statusLine={<VoiceStageStatusLine status={status} />}
              />
            )
          })}
          {showLocalFallbackTile && (
            <VoiceStageParticipantTile
              key="participant-local-fallback"
              userId={user?.id}
              isLocal
              quiet={muted || deafened || serverMuted || serverDeafened}
              avatarUrl={user?.avatar_url}
              initial={localInitial}
              name={user?.username ?? t('You')}
              statusLine={<VoiceStageStatusLine status={voiceStageStatus({ muted, deafened, serverMuted, serverDeafened })} />}
            />
          )}
          {state.cameraStream && (
            <VoiceMediaPreview
              kind="camera"
              data-person-id={user?.id}
              className={`voice-stage-share-tile camera-preview${theaterStreamKey === 'local-camera' ? ' is-theater-focused' : ''}`}
              data-fullscreen-key="camera"
              onMouseMove={handleTileMouseMove}
              onMouseLeave={handleTileMouseLeave}
              onDoubleClick={theaterStreamKey === 'local-camera' ? toggleTileFullscreen : undefined}
            >
              <video ref={attachCameraPreviewElement} autoPlay muted playsInline onLoadedMetadata={markPortraitVideo} onResize={markPortraitVideo} />
              <VoiceStageCameraRing userId={user?.id} isLocal quiet={muted || deafened || serverMuted || serverDeafened} />
              {(showStreamOffers || (showTheaterStrip && theaterStreamKey !== 'local-camera')) && (
                <button type="button" className="screen-share-strip-focus" aria-label={t('Focus your camera')} onClick={() => toggleTheaterStream('local-camera')} />
              )}
              <div className="screen-share-info-overlay">{mediaOwnerAvatar(null, true)}<span className="screen-share-info-text">{user?.username ?? t('You')}</span></div>
              {user?.id && <ViewerAvatars viewerIds={getViewerIds('camera', user.id)} members={members} />}
              <div className="screen-share-controls-bar">
                <div className="screen-share-controls-left" />
                <div className="screen-share-controls-right">
                  <button
                    type="button"
                    className="screen-share-controls-btn screen-share-focus-btn"
                    title={fullscreenTileKey ? t('Switch to focus view') : theaterStreamKey === 'local-camera' ? t('Exit focus view') : t('Focus camera')}
                    aria-label={fullscreenTileKey ? t('Switch to focus view') : theaterStreamKey === 'local-camera' ? t('Exit focus view') : t('Focus camera')}
                    onClick={() => toggleTheaterStream('local-camera')}
                  >
                    {!fullscreenTileKey && theaterStreamKey === 'local-camera' ? <LayoutGrid size={16} /> : <PanelsTopLeft size={16} />}
                  </button>
                  {isMobileViewport && state.canSwitchCamera && (
                    <button
                      type="button"
                      className="screen-share-controls-btn"
                      title={state.cameraFacingMode === 'user' ? t('Switch to rear camera') : t('Switch to front camera')}
                      aria-label={state.cameraFacingMode === 'user' ? t('Switch to rear camera') : t('Switch to front camera')}
                      aria-busy={isSwitchingCamera}
                      disabled={isSwitchingCamera}
                      onClick={() => void handleSwitchCamera()}
                    >
                      <SwitchCameraIcon size={16} />
                    </button>
                  )}
                  <button type="button" className="screen-share-controls-btn" title={fullscreenTileKey === 'camera' ? t('Exit fullscreen') : t('Enter fullscreen')} aria-label={fullscreenTileKey === 'camera' ? t('Exit fullscreen') : t('Enter fullscreen')} onClick={(e) => {
                    const tile = (e.currentTarget as HTMLElement).closest('.screen-share-preview') as HTMLElement | null
                    if (!tile) return
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => { })
                    else void tile.requestFullscreen?.().catch(() => { })
                  }}>
                    {fullscreenTileKey === 'camera' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </button>
                </div>
              </div>
            </VoiceMediaPreview>
          )}
          {state.isScreenSharing && state.screenStream && (
            <VoiceMediaPreview kind="screen" data-person-id={user?.id} className={`voice-stage-share-tile voice-stage-stream-tile${theaterStreamKey === 'local-screen' ? ' is-theater-focused' : ''}`} data-fullscreen-key="screen" onMouseMove={handleTileMouseMove} onMouseLeave={handleTileMouseLeave} onDoubleClick={theaterStreamKey === 'local-screen' ? toggleTileFullscreen : undefined}>
              {isScreenPreviewPaused ? (
                <PausedStreamPreview
                  track={state.screenStream.getVideoTracks()[0] ?? null}
                  byUser={!isScreenPreviewAutoPaused}
                  onShow={onResumeScreenPreview}
                />
              ) : <><video autoPlay muted playsInline ref={attachScreenPreviewElement} /><StreamPictureNotice key={state.screenStream.id} own isWindow={state.screenStream.getVideoTracks()[0]?.getSettings?.().displaySurface === 'window'} /></>}
              {showTheaterStrip && theaterStreamKey !== 'local-screen' && (
                <button type="button" className="screen-share-strip-focus" aria-label={t('Focus your screen share')} onClick={() => toggleTheaterStream('local-screen')} />
              )}
              <div className="screen-share-info-overlay">
                {mediaOwnerAvatar(null, true)}
                <span className="screen-share-info-text">{t('Screen share · You')}</span>
                {!screenShareAudioSupported() && (
                  <span className="screen-share-info-text screen-share-no-audio"><VolumeX size={12} aria-hidden="true" />{t('No screen audio on this system')}</span>
                )}
              </div>
              {user?.id && <ViewerAvatars viewerIds={getViewerIds('screen', user.id)} members={members} />}
              <div className="screen-share-controls-bar">
                <div className="screen-share-controls-left" />
                <div className="screen-share-controls-right">
                  <ScreenShareQualityMenu onChange={onScreenShareQualityChange} />
                  {!isScreenPreviewPaused && (
                    <button
                      type="button"
                      className="screen-share-controls-btn"
                      title={t('Pause preview')}
                      aria-label={t('Pause preview')}
                      onClick={onPauseScreenPreview}
                    >
                      <EyeOff size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="screen-share-controls-btn screen-share-focus-btn"
                    title={fullscreenTileKey ? t('Switch to focus view') : theaterStreamKey === 'local-screen' ? t('Exit focus view') : t('Focus stream')}
                    aria-label={fullscreenTileKey ? t('Switch to focus view') : theaterStreamKey === 'local-screen' ? t('Exit focus view') : t('Focus stream')}
                    onClick={() => toggleTheaterStream('local-screen')}
                  >
                    {!fullscreenTileKey && theaterStreamKey === 'local-screen' ? <LayoutGrid size={16} /> : <PanelsTopLeft size={16} />}
                  </button>
                  <button type="button" className="screen-share-controls-btn" title={fullscreenTileKey === 'screen' ? t('Exit fullscreen') : t('Enter fullscreen')} aria-label={fullscreenTileKey === 'screen' ? t('Exit fullscreen') : t('Enter fullscreen')} onClick={(e) => {
                    const tile = (e.currentTarget as HTMLElement).closest('.screen-share-preview') as HTMLElement | null
                    if (!tile) return
                    if (document.fullscreenElement) void document.exitFullscreen().catch(() => { })
                    else void tile.requestFullscreen?.().catch(() => { })
                  }}>
                    {fullscreenTileKey === 'screen' ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </button>
                </div>
              </div>
            </VoiceMediaPreview>
          )}
          {remoteScreenSharePlaceholders.map((peerId) => {
            const isConnecting = watchedRemoteScreenPeerIds.has(peerId)
            return (
              <div key={`screen-available-${peerId}`} data-person-id={resolvePeerVolumeKey(peerId)} className="voice-stage-hidden-media-tile voice-stage-share-tile voice-stage-stream-tile">
                {mediaOwnerAvatar(peerId)}
                {isConnecting ? (
                  <ConnectingStream
                    owner={remoteShareOwner(peerId)}
                    stalled={state.stalledRemoteScreenPeerIds.has(peerId)}
                    onRetry={() => retryRemoteScreenShare(peerId)}
                    onStop={() => setRemoteMediaSubscribed(peerId, 'screen', false)}
                  />
                ) : (
                  <>
                    <div className="voice-stage-hidden-media-title">{t('{{owner}} is sharing their screen', { owner: remoteShareOwner(peerId) })}</div>
                    <div className="voice-stage-hidden-media-sub">{t('Nothing is downloaded until you start watching.')}</div>
                  </>
                )}
                <ViewerAvatars viewerIds={getViewerIds('screen', peerId)} members={members} />
                {!isConnecting && (
                  <button
                    type="button"
                    className="voice-stage-hidden-media-show"
                    onClick={() => {
                      setRemoteMediaSubscribed(peerId, 'screen', true)
                      // The stream takes the place of its card, unless another one is in focus.
                      if (showStreamOffers) setTheaterStreamKey(`screen-${peerId}`)
                    }}
                  >
                    <Play size={14} aria-hidden="true" />
                    {t('Watch stream')}
                  </button>
                )}
              </div>
            )
          })}
          {remoteMediaPlaceholdersToRender.map((placeholder) => (
            <div key={`hidden-${placeholder.key}`} data-person-id={resolvePeerVolumeKey(placeholder.peerId)} className="voice-stage-hidden-media-tile">
              {mediaOwnerAvatar(placeholder.peerId)}
              <div className="voice-stage-hidden-media-title">
                {t('{{label}} hidden', { label: placeholder.label })}
              </div>
              <div className="voice-stage-hidden-media-sub">{remoteShareOwner(placeholder.peerId)}</div>
              <button
                type="button"
                className="voice-stage-hidden-media-show"
                onClick={() => setRemoteMediaHidden(placeholder.peerId, placeholder.kind, false)}
              >
                <Eye size={14} />
                {t('Show')}
              </button>
            </div>
          ))}
          {pendingRemoteCameraTracks.map((track) => (
            <span key={`pending-${track.id}`} className="voice-stage-pending-camera" aria-hidden="true">
              <RemoteVideoTrack track={track} />
            </span>
          ))}
          {remoteVideoTrackEntries.map(({ peerId, track, label, kind, pending }) => {
            const volumeKey = resolvePeerVolumeKey(peerId)
            const screenVolumeKey = remotePlaybackVolumeKey('screen', volumeKey)
            const currentVol = getRemotePlaybackVolume(
              peerVolumeByUserId,
              kind === 'screen' ? 'screen' : 'voice',
              volumeKey,
            )
            const tileKey = remoteTileKey(kind, peerId, track)
            const theaterKey = remoteTheaterKey(kind, peerId, track)
            const owner = remoteShareOwner(peerId)
            const isHidden = isRemoteMediaHidden(peerId, kind)
            const inOwnWindow = kind === 'screen' && peerId === streamWindowPeerId
            if (kind === 'screen' && !watchedRemoteScreenPeerIds.has(peerId)) return null
            if (kind === 'camera' && isHidden) return null
            // The volume control appears only while the stream carries sound; the hook re-renders
            // the stage when a screen audio track arrives or ends.
            const hasScreenAudio = kind === 'screen' && !!state.remoteStreams.get(peerId)?.getAudioTracks()
              .some((audio) => audio.readyState === 'live' && isScreenShareAudioTrack(audio))
            return (
              <VoiceMediaPreview
                key={tileKey}
                kind={kind}
                data-person-id={volumeKey}
                className={`remote-screen-preview voice-stage-share-tile${kind === 'screen' ? ' voice-stage-stream-tile' : ''}${theaterStreamKey === theaterKey ? ' is-theater-focused' : ''}`}
                data-fullscreen-key={tileKey}
                onMouseMove={handleTileMouseMove}
                onMouseLeave={handleTileMouseLeave}
                onDoubleClick={theaterStreamKey === theaterKey ? toggleTileFullscreen : undefined}
              >
                {inOwnWindow ? (
                  <div className="voice-stage-connecting">
                    <div className="voice-stage-hidden-media-title">{t('Shown in its own window')}</div>
                    <div className="voice-stage-connecting-actions">
                      <button type="button" className="voice-stage-hidden-media-show" onClick={onCloseStreamWindow}>{t('Show it here')}</button>
                    </div>
                  </div>
                ) : <RemoteVideoTrack track={track} />}
                {kind === 'camera' && <VoiceStageCameraRing userId={resolvePeerVolumeKey(peerId)} isLocal={false} quiet={effectiveDeafened} />}
                {kind === 'screen' && !pending && !inOwnWindow && <StreamPictureNotice key={track.id} own={false} isWindow={isWindowShareTrack(track)} />}
                {pending && !inOwnWindow && (
                  <div className="voice-stage-connecting">
                    <ConnectingStream
                      owner={owner}
                      stalled={state.stalledRemoteScreenPeerIds.has(peerId)}
                      onRetry={() => retryRemoteScreenShare(peerId)}
                      onStop={() => setRemoteMediaSubscribed(peerId, 'screen', false)}
                    />
                  </div>
                )}
                {((showStreamOffers && kind === 'camera') || (showTheaterStrip && theaterStreamKey !== theaterKey)) && (
                  <button type="button" className="screen-share-strip-focus" aria-label={kind === 'screen' ? t("Focus {{owner}}'s screen share", { owner }) : t("Focus {{owner}}'s camera", { owner })} onClick={() => toggleTheaterStream(theaterKey)} />
                )}
                {!pending && !(showStreamOffers && kind === 'camera') && (!showTheaterStrip || theaterStreamKey === theaterKey) && (
                  <LoweredQualityNotice cause={state.loweredRemoteVideos.get(remoteVideoKey(peerId, kind))} owner={owner} />
                )}
                <div className="screen-share-info-overlay">{mediaOwnerAvatar(peerId, true)}<span className="screen-share-info-text">{kind === 'camera' ? owner : `${label} · ${owner}`}</span></div>
                <ViewerAvatars viewerIds={getViewerIds(kind, peerId)} members={members} />
                <div className="screen-share-controls-bar">
                  <div className="screen-share-controls-left">
                    {hasScreenAudio && (
                      <div className="screen-share-volume-container">
                        <button type="button" className="screen-share-volume-btn" title={currentVol === 0 ? t('Unmute') : t('Mute')} onClick={() => {
                          const isMuted = currentVol === 0
                          let newVal: number
                          if (isMuted) {
                            const savedVal = readPreviousScreenPlaybackVolume(volumeKey)
                            newVal = savedVal > 0 ? savedVal : DEFAULT_REMOTE_PLAYBACK_VOLUME
                          } else {
                            writePreviousScreenPlaybackVolume(volumeKey, currentVol)
                            newVal = 0
                          }
                          const next = writeRemotePlaybackVolumes({
                            ...readRemotePlaybackVolumes(),
                            [screenVolumeKey]: newVal,
                          })
                          setPeerVolumeByUserId(next)
                          window.dispatchEvent(new CustomEvent(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT))
                        }}>
                          {currentVol === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                        </button>
                        <div className="screen-share-volume-slider-wrap">
                          <input type="range" min={0} max={100} value={currentVol} className="screen-share-volume-slider" title={t('Volume: {{currentVol}}%', { currentVol })} onChange={(e) => {
                            const val = normalizeRemoteScreenPlaybackVolume(Number(e.target.value))
                            const next = writeRemotePlaybackVolumes({
                              ...readRemotePlaybackVolumes(),
                              [screenVolumeKey]: val,
                            })
                            setPeerVolumeByUserId(next)
                            window.dispatchEvent(new CustomEvent(REMOTE_PLAYBACK_VOLUME_CHANGED_EVENT))
                          }} />
                          <span className="screen-share-volume-value">{currentVol}%</span>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="screen-share-controls-right">
                    <button
                      type="button"
                      className="screen-share-controls-btn"
                      title={kind === 'screen' ? t('Stop watching') : t('Hide camera')}
                      onClick={() => {
                        if (kind === 'screen') setRemoteMediaSubscribed(peerId, 'screen', false)
                        else setRemoteMediaHidden(peerId, kind, true, label)
                      }}
                    >
                      <EyeOff size={16} />
                    </button>
                    {kind === 'screen' && onOpenStreamWindow && !inOwnWindow && (
                      <button
                        type="button"
                        className="screen-share-controls-btn"
                        title={t('Open in its own window')}
                        aria-label={t('Open {{owner}}\'s stream in its own window', { owner })}
                        onClick={() => onOpenStreamWindow(peerId)}
                      >
                        <PictureInPicture2 size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="screen-share-controls-btn screen-share-focus-btn"
                      title={fullscreenTileKey ? t('Switch to focus view') : theaterStreamKey === theaterKey ? t('Exit focus view') : kind === 'screen' ? t('Focus stream') : t('Focus camera')}
                      aria-label={fullscreenTileKey ? t('Switch to focus view') : theaterStreamKey === theaterKey ? t('Exit focus view') : kind === 'screen' ? t('Focus stream') : t('Focus camera')}
                      onClick={() => toggleTheaterStream(theaterKey)}
                    >
                      {!fullscreenTileKey && theaterStreamKey === theaterKey ? <LayoutGrid size={16} /> : <PanelsTopLeft size={16} />}
                    </button>
                    <button type="button" className="screen-share-controls-btn" title={fullscreenTileKey === tileKey ? t('Exit fullscreen') : t('Enter fullscreen')} aria-label={fullscreenTileKey === tileKey ? t('Exit fullscreen') : t('Enter fullscreen')} onClick={(e) => {
                      const tile = (e.currentTarget as HTMLElement).closest('.screen-share-preview') as HTMLElement | null
                      if (!tile) return
                      if (document.fullscreenElement) void document.exitFullscreen().catch(() => { })
                      else void tile.requestFullscreen?.().catch(() => { })
                    }}>
                      {fullscreenTileKey === tileKey ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                    </button>
                  </div>
                </div>
              </VoiceMediaPreview>
            )
          })}
          {stripHiddenCount > 0 && (
            <button
              type="button"
              className="screen-share-strip-more"
              aria-label={t('Show everyone ({{stripHiddenCount}} more)', { stripHiddenCount })}
              title={t('Show everyone')}
              onClick={() => setTheaterStreamKey(null)}
            >
              +{stripHiddenCount}
            </button>
          )}
          {hasTheaterFocus && (
            <button
              type="button"
              className="screen-share-strip-toggle"
              aria-pressed={theaterStripVisible}
              aria-label={theaterStripVisible ? t('Hide participants') : t('Show participants')}
              title={theaterStripVisible ? t('Hide participants') : t('Show participants')}
              onClick={() => setTheaterStripVisible((visible) => !visible)}
            >
              {theaterStripVisible ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
            </button>
          )}
        </div>
      )}
    </>
  )
}
