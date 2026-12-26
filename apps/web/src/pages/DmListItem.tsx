import type { MouseEvent } from 'react'
import { BellOff, Users, X } from 'lucide-react'
import type { DmChannel } from '../api'
import AvatarImage from '../components/AvatarImage'
import StatusMessageText from '../components/StatusMessageText'
import { lastMessageLine, lastMessageTime } from '../dmLastMessage'
import { formatDateTime } from '../dateFormat'
import { normalizePresence } from '../friendsList'
import { t } from '../i18n'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import { useBlocksStore } from '../stores/blocks'

function presenceText(channel: DmChannel): string {
  const presence = normalizePresence(channel.peer_status)
  return presence === 'online' ? t('Online') : presence === 'dnd' ? t('Do Not Disturb') : t('Offline')
}

/** One conversation in the list: who it is with, its newest message and when that was written. */
export default function DmListItem({ channel, active, unread, muted, myUserId, onOpen, onPrefetch, onMenu, onHide }: {
  channel: DmChannel
  active: boolean
  unread: number
  muted: boolean
  myUserId: string | undefined
  onOpen: () => void
  onPrefetch: () => void
  onMenu: (event: MouseEvent<HTMLElement>) => void
  onHide: () => void
}) {
  const name = channel.peer_username
  const blocked = useBlocksStore((state) => state.ids)
  const line = lastMessageLine(channel, myUserId, blocked)
  return (
    <div
      className={`social-dm-item${active ? ' active' : ''}${unread > 0 && !muted ? ' is-unread' : ''}`}
      onPointerEnter={onPrefetch}
      onContextMenu={onMenu}
    >
      <button
        type="button"
        className="social-dm-open"
        onFocus={onPrefetch}
        onClick={(event) => {
          event.currentTarget.blur()
          onOpen()
        }}
        aria-label={channel.is_group ? t('Open group {{peer_username}}', { peer_username: name }) : t('Open DM with {{peer_username}}', { peer_username: name })}
        aria-description={[channel.is_group ? null : presenceText(channel), line].filter(Boolean).join(', ')}
        aria-current={active ? 'page' : undefined}
      >
        <span className={channel.is_group ? 'home-member-avatar social-dm-group-avatar' : `home-member-avatar avatar-status-${channel.peer_status ?? 'offline'}`}>
          {channel.is_group ? (
            <Users size={18} aria-hidden="true" />
          ) : channel.peer_avatar_url ? (
            <AvatarImage url={channel.peer_avatar_url} playOnHoverOf=".social-dm-item" />
          ) : (
            name.charAt(0).toUpperCase()
          )}
        </span>
        <span className="social-dm-copy">
          <span className="social-dm-top">
            <span className="social-dm-name" title={name}>{name}</span>
            {line !== null && channel.last_message_at && (
              <time className="social-dm-time" dateTime={channel.last_message_at} title={formatDateTime(channel.last_message_at)}>{lastMessageTime(channel.last_message_at)}</time>
            )}
          </span>
          <span className="social-dm-bottom">
            <span className="social-dm-line">
              {line ?? (channel.is_group
                ? t('{{count}} members', { count: channel.members?.length ?? 0 })
                : <StatusMessageText message={channel.peer_status_message} fallback={presenceText(channel)} />)}
            </span>
            {muted && <span className="social-dm-muted" role="img" aria-label={t('Muted conversation')} title={t('Muted conversation')}><BellOff size={13} aria-hidden="true" /></span>}
            {unread > 0 && <span className="social-dm-unread">{formatBadgeCount(unread)}</span>}
          </span>
        </span>
      </button>
      <button
        type="button"
        className="social-dm-close"
        title={t('Hide conversation')}
        aria-label={channel.is_group ? t('Hide group {{peer_username}}', { peer_username: name }) : t('Hide DM with {{peer_username}}', { peer_username: name })}
        onClick={onHide}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  )
}
