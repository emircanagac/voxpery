import { memo, type ReactNode } from 'react'
import AvatarImage from './AvatarImage'
import { useIsSpeaking } from '../stores/voiceSpeaking'

type SpeakingProps = {
  userId: string | null | undefined
  isLocal: boolean
  /** Muted, deafened, or a remote participant while you are deafened: never shown as speaking. */
  quiet: boolean
}

function avatarContent(avatarUrl: string | null | undefined, initial: string, speaking = false): ReactNode {
  return avatarUrl ? <AvatarImage url={avatarUrl} playing={speaking} /> : initial
}

/** Avatar and name of a voice participant in the channel list. */
export const VoiceParticipantIdentity = memo(function VoiceParticipantIdentity({
  userId,
  isLocal,
  quiet,
  avatarUrl,
  username,
}: SpeakingProps & { avatarUrl: string | null | undefined; username: string }) {
  const speaking = useIsSpeaking(userId, isLocal) && !quiet
  return (
    <>
      <div className={`voice-participant-avatar ${speaking ? 'is-speaking' : ''}`}>
        {avatarContent(avatarUrl, username.charAt(0).toUpperCase())}
      </div>
      <span title={username} className={`voice-participant-name${speaking ? ' is-speaking' : ''}`}>{username}</span>
    </>
  )
})

/** A participant tile on the voice stage: avatar, name and the status line below them. */
export function VoiceStageParticipantTile({
  userId,
  isLocal,
  quiet,
  avatarUrl,
  initial,
  name,
  statusLine,
}: SpeakingProps & { avatarUrl: string | null | undefined; initial: string; name: string; statusLine: ReactNode }) {
  const speaking = useIsSpeaking(userId, isLocal) && !quiet
  return (
    <div className={`voice-stage-tile${speaking ? ' is-speaking' : ''}`}>
      <div className={`voice-stage-avatar${speaking ? ' is-speaking' : ''}`}>{avatarContent(avatarUrl, initial, speaking)}</div>
      <div className={`voice-stage-name${speaking ? ' is-speaking' : ''}`} title={name}>{name}</div>
      {statusLine}
    </div>
  )
}

/** The speaking ring over a camera tile, drawn by its own element so the tile does not redraw. */
export const VoiceStageCameraRing = memo(function VoiceStageCameraRing({ userId, isLocal, quiet }: SpeakingProps) {
  const speaking = useIsSpeaking(userId, isLocal) && !quiet
  return <span className={`voice-stage-camera-ring${speaking ? ' is-speaking' : ''}`} aria-hidden="true" />
})
