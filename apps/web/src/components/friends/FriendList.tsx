import { MessageCircle, MoreHorizontal, Radio, Volume2 } from 'lucide-react'
import type { Friend } from '../../api/contracts'
import { friendMember, isActiveFriend } from '../../friendsList'
import { useConnectionLost } from '../../hooks/useConnectionLost'
import { useSocialActivity } from '../../hooks/useSocialActivity'
import { t } from '../../i18n'
import { buttonAnchor, pointerAnchor } from '../../menuAnchor'
import type { SocialActivityEntry } from '../../socialActivity'
import { useAppStore } from '../../stores/app'
import { FRIENDS_PLACE, openPersonMenu, openProfile } from '../../stores/people'
import { canJoinVoice } from '../../voiceRooms'
import { presenceLabel } from '../../pages/homeSocialModel'
import PersonAvatar from '../PersonAvatar'
import StatusMessageText from '../StatusMessageText'
import { joinVoiceChannelInPlace } from '../voiceChannelNavigation'
import RequestGroup from './RequestGroup'

/** Friends in three groups: in a voice channel this person can see, online, and offline. */
export default function FriendList({ friends, openingPeerId, onMessage }: {
  friends: Friend[]
  openingPeerId: string | null
  onMessage: (friendId: string) => Promise<void>
}) {
  const voice = new Map(useSocialActivity().map((entry) => [entry.userId, entry]))
  const connectionLost = useConnectionLost()
  const groups = [
    { title: t('In voice'), friends: friends.filter((friend) => voice.has(friend.id)) },
    { title: t('Online'), friends: friends.filter((friend) => !voice.has(friend.id) && isActiveFriend(friend)) },
    { title: presenceLabel('offline', connectionLost), friends: friends.filter((friend) => !isActiveFriend(friend)) },
  ]
  return groups.map((group) => group.friends.length > 0 && (
    <RequestGroup key={group.title} title={group.title} count={group.friends.length}>
      {group.friends.map((friend) => (
        <FriendRow key={friend.id} friend={friend} connectionLost={connectionLost} voice={voice.get(friend.id) ?? null} openingPeerId={openingPeerId} onMessage={onMessage} />
      ))}
    </RequestGroup>
  ))
}

function FriendRow({ friend, connectionLost, voice, openingPeerId, onMessage }: {
  friend: Friend
  connectionLost: boolean
  voice: SocialActivityEntry | null
  openingPeerId: string | null
  onMessage: (friendId: string) => Promise<void>
}) {
  const joinedChannelId = useAppStore((state) => state.joinedVoiceChannelId)
  const joining = useAppStore((state) => state.joiningVoiceChannelId !== null)
  const opening = openingPeerId === friend.id
  const place = voice && `${voice.channel.name} · ${voice.server.name}`
  return (
    <div
      className={`home-member-row ${opening ? 'is-loading' : ''}`}
      aria-disabled={opening}
      onContextMenu={(event) => {
        event.preventDefault()
        openPersonMenu(friendMember(friend), FRIENDS_PLACE, pointerAnchor(event))
      }}
    >
      <button
        type="button"
        className="home-member-profile-button"
        aria-label={t('View profile for {{username}}', { username: friend.username })}
        onClick={() => openProfile(friendMember(friend), FRIENDS_PLACE)}
      >
        <PersonAvatar username={friend.username} avatarUrl={friend.avatar_url} status={friend.status} playOnHoverOf=".home-member-row" />
      </button>
      <button
        type="button"
        className="home-member-main"
        aria-label={place
          ? t('Message {{username}}, in voice: {{place}}', { username: friend.username, place })
          : t('Message {{username}}', { username: friend.username })}
        disabled={opening}
        onClick={() => void onMessage(friend.id)}
      >
        <span className="home-member-meta">
          <strong title={friend.username}>{friend.username}</strong>
          {voice
            ? (
              <span className="friend-voice" title={place ?? undefined}>
                {voice.screenSharing ? <Radio size={13} aria-hidden="true" /> : <Volume2 size={13} aria-hidden="true" />}
                <span>{place}</span>
              </span>
            )
            : <span><StatusMessageText message={friend.status_message} fallback={presenceLabel(friend.status, connectionLost)} /></span>}
        </span>
      </button>
      <div className="home-member-actions">
        {/* Friend Activity has this button too; where that column is hidden, the row carries it. */}
        {voice && voice.channel.id !== joinedChannelId && canJoinVoice(voice.channel) && (
          <button type="button" className="social-activity-join friend-join" aria-label={t('Join {{name}}', { name: voice.channel.name })} disabled={joining} onClick={() => void joinVoiceChannelInPlace(voice.channel.id)}>
            {t('Join')}
          </button>
        )}
        <button type="button" className="home-member-action home-member-action--message"
          title={t('Send a message to {{username}}', { username: friend.username })} tabIndex={-1} aria-hidden="true"
          disabled={openingPeerId !== null} onClick={() => void onMessage(friend.id)}>
          <MessageCircle size={17} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="home-member-action"
          title={t('More actions for {{username}}', { username: friend.username })}
          aria-label={t('More actions for {{username}}', { username: friend.username })}
          disabled={opening}
          onClick={(event) => {
            event.stopPropagation()
            openPersonMenu(friendMember(friend), FRIENDS_PLACE, buttonAnchor(event, { align: 'end' }))
          }}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
    </div>
  )
}
