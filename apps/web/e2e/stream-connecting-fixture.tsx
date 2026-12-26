/* eslint-disable react-refresh/only-export-components -- Browser-only test harness, not a Fast Refresh module. */
import { useSyncExternalStore, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { RemoteTrackPublication, RemoteVideoTrack, Track, TrackEvent } from 'livekit-client'
import VoiceStage from '../src/components/VoiceStage'
import { associateLiveKitVideoTrack } from '../src/webrtc/livekitVideoAttachment'

/**
 * Shows a watched stream whose first packets were lost, with LiveKit's own track classes and a
 * stand-in for the media server: it forwards the picture only while the client asks for it.
 * `attached: false` leaves the stage out, so nothing in the page shows the stream.
 */
export async function mountLostFirstPackets({ attached }: { attached: boolean }) {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const context = canvas.getContext('2d')!
  let frame = 0
  setInterval(() => {
    context.fillStyle = `hsl(${(frame++ * 12) % 360} 80% 50%)`
    context.fillRect(0, 0, canvas.width, canvas.height)
  }, 50)
  const [picture] = canvas.captureStream(20).getVideoTracks()

  const publisher = new RTCPeerConnection()
  const viewer = new RTCPeerConnection()
  publisher.onicecandidate = ({ candidate }) => { void viewer.addIceCandidate(candidate ?? undefined) }
  viewer.onicecandidate = ({ candidate }) => { void publisher.addIceCandidate(candidate ?? undefined) }
  const { sender } = publisher.addTransceiver('video', { direction: 'sendonly' })
  const received = new Promise<RTCTrackEvent>((resolve) => { viewer.ontrack = resolve })
  await publisher.setLocalDescription(await publisher.createOffer())
  await viewer.setRemoteDescription(publisher.localDescription!)
  await viewer.setLocalDescription(await viewer.createAnswer())
  await publisher.setRemoteDescription(viewer.localDescription!)
  const { track, receiver } = await received

  const info = { sid: 'TR_screen', name: 'screen', muted: false, source: 3, layers: [], codecs: [] }
  const publication = new RemoteTrackPublication(Track.Kind.Video, info as never, true)
  let requested = true
  publication.on(TrackEvent.UpdateSettings, (settings) => { requested = !settings.disabled })
  const liveKitTrack = new RemoteVideoTrack(track, info.sid, receiver, {})
  publication.setTrack(liveKitTrack)
  associateLiveKitVideoTrack(track, liveKitTrack)

  if (attached) {
    const fixture = document.createElement('div')
    fixture.id = 'stream-connecting-fixture'
    fixture.style.cssText = 'position:fixed;inset:0;z-index:2000;background:#171717;display:flex'
    document.body.appendChild(fixture)
    createRoot(fixture).render(<Stage track={track} />)
  }

  // The server starts to send and says so; those packets never arrive. It goes on only for a client
  // that still wants the picture.
  await new Promise((resolve) => setTimeout(resolve, 500))
  liveKitTrack.setStreamState(Track.StreamState.Active)
  setInterval(() => { void sender.replaceTrack(requested ? picture : null) }, 500)
  return track
}

function Stage({ track }: { track: MediaStreamTrack }) {
  const pending = useSyncExternalStore((changed) => {
    track.addEventListener('mute', changed)
    track.addEventListener('unmute', changed)
    return () => {
      track.removeEventListener('mute', changed)
      track.removeEventListener('unmute', changed)
    }
  }, () => track.muted)
  const nothing = () => {}
  const watched = new Set(['publisher'])
  const props = {
    avatarParticipants: [],
    channelParticipants: [],
    getScreenShareViewerIds: () => [],
    isRemoteMediaHidden: () => false,
    localFallbackTileCount: 0,
    mediaOwnerAvatar: () => <span />,
    members: [],
    peerVolumeByUserId: {},
    pendingRemoteCameraTracks: [],
    remoteMediaPlaceholdersToRender: [],
    remoteScreenSharePlaceholders: [],
    remoteShareOwner: () => 'Publisher',
    remoteVideoTrackEntries: [{ peerId: 'publisher', track, label: 'Screen share', kind: 'screen', pending }],
    resolvePeerVolumeKey: (peerId: string) => peerId,
    setStageElement: nothing,
    showVoiceStage: true,
    stageColumns: 1,
    stageDensity: 'standard',
    stageStyle: undefined,
    state: { remoteStreams: new Map(), loweredRemoteVideos: new Map(), stalledRemoteScreenPeerIds: new Set(), watchedRemoteScreenPeerIds: watched },
    totalStageTiles: 1,
    user: null,
    voiceControls: {},
    watchedRemoteScreenPeerIds: watched,
  } as unknown as ComponentProps<typeof VoiceStage>
  return <VoiceStage {...props} />
}
