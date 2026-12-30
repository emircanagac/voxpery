import type { MouseEvent } from 'react'
import { t } from '../i18n'
import type { DmChannel } from '../api/contracts'
import { formatDate } from '../dateFormat'
import { useConnectionLost } from '../hooks/useConnectionLost'
import { pointerAnchor } from '../menuAnchor'
import { presenceLabel } from '../pages/homeSocialModel'
import { openPersonMenu } from '../stores/people'
import { useStatusMessageText } from '../statusMessage'
import AvatarImage from './AvatarImage'
import MemberNoteField from './MemberNoteField'
import MutualsList from './MutualsList'

/** The other person of the open one-to-one DM, beside the conversation. */
export default function DmPeerPanel({ channel }: { channel: DmChannel }) {
  const connectionLost = useConnectionLost()
  const statusMessage = useStatusMessageText(channel.peer_status_message)
  const aboutMe = channel.peer_about_me?.trim()
  const memberSince = channel.peer_account_created_at ? formatDate(channel.peer_account_created_at) : ''
  const status = channel.peer_status === 'online' || channel.peer_status === 'dnd' ? channel.peer_status : 'offline'

  const openMenu = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault()
    openPersonMenu({
      user_id: channel.peer_id, username: channel.peer_username, avatar_url: channel.peer_avatar_url, status: channel.peer_status, role: '',
    }, { serverId: null, inDm: true }, pointerAnchor(event))
  }

  return (
    <section
      className={`dm-peer${channel.peer_banner_url ? ' has-banner' : ''}`}
      aria-label={t('Profile of {{username}}', { username: channel.peer_username })}
    >
      {channel.peer_banner_url && <div className="dm-peer-banner"><AvatarImage url={channel.peer_banner_url} playing /></div>}
      <div className={`dm-peer-avatar avatar-status-${status}`} aria-hidden="true" onContextMenu={openMenu}>
        {channel.peer_avatar_url
          ? <AvatarImage url={channel.peer_avatar_url} playing />
          : channel.peer_username.charAt(0).toUpperCase()}
      </div>
      <h2 className="dm-peer-name" onContextMenu={openMenu}>{channel.peer_username}</h2>
      <div className="dm-peer-status">{presenceLabel(status, connectionLost)}</div>
      {statusMessage && <div className="member-profile-status-message">{statusMessage}</div>}
      {aboutMe && (
        <div className="member-profile-section">
          <div className="member-profile-section-title">{t('About me')}</div>
          <div className="member-profile-about">{aboutMe}</div>
        </div>
      )}
      {memberSince && (
        <div className="member-profile-section">
          <div className="member-profile-section-title">{t('Member since')}</div>
          <div className="member-profile-about">{memberSince}</div>
        </div>
      )}
      <MutualsList userId={channel.peer_id} />
      <MemberNoteField key={channel.peer_id} userId={channel.peer_id} username={channel.peer_username} />
    </section>
  )
}
