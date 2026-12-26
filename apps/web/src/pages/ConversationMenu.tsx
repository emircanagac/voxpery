import { CheckCheck, Pin, PinOff, Settings2, UserPlus, UserRound, X } from 'lucide-react'
import type { DmChannel } from '../api/contracts'
import { markConversationAsRead } from '../channelActions'
import InviteToServerItem from '../components/InviteToServerItem'
import Menu, { MenuItem, MenuSeparator, type MenuAnchor } from '../components/Menu'
import { MuteItem } from '../components/NotificationItems'
import { t } from '../i18n'
import { DELETED_PEER_ID } from './homeSocialModel'
import { useAppStore } from '../stores/app'
import { FRIENDS_PLACE, openProfile } from '../stores/people'

interface ConversationMenuProps {
  channel: DmChannel
  anchor: MenuAnchor
  pinning: boolean
  onClose: () => void
  onHide: (channelId: string) => void
  onPin: (channelId: string, pinned: boolean) => void
  onGroupDialog: (kind: 'settings' | 'add') => void
}

/** The menu of a direct message or group in the list. */
export default function ConversationMenu({ channel, anchor, pinning, onClose, onHide, onPin, onGroupDialog }: ConversationMenuProps) {
  const unread = useAppStore((state) => state.dmUnread[channel.id] ?? 0)
  return (
    <Menu anchor={anchor} label={t('Actions for {{username}}', { username: channel.peer_username })} onClose={onClose}>
      {channel.is_group ? (
        <>
          <MenuItem icon={<Settings2 size={16} />} onSelect={() => onGroupDialog('settings')}>{t('Group settings')}</MenuItem>
          <MenuItem icon={<UserPlus size={16} />} onSelect={() => onGroupDialog('add')}>{t('Add members')}</MenuItem>
        </>
      ) : (
        <MenuItem
          icon={<UserRound size={16} />}
          onSelect={() => openProfile({
            user_id: channel.peer_id,
            username: channel.peer_username,
            avatar_url: channel.peer_avatar_url,
            status: channel.peer_status,
            role: '',
          }, FRIENDS_PLACE)}
        >
          {t('View profile')}
        </MenuItem>
      )}
      <MenuItem icon={<CheckCheck size={16} />} disabled={!unread} onSelect={() => { void markConversationAsRead(channel.id) }}>{t('Mark as read')}</MenuItem>
      <MenuItem icon={channel.is_pinned ? <PinOff size={16} /> : <Pin size={16} />} disabled={pinning} onSelect={() => onPin(channel.id, !channel.is_pinned)}>
        {channel.is_pinned ? t('Unpin conversation') : t('Pin conversation')}
      </MenuItem>
      <MuteItem kind="dm" id={channel.id} />
      {!channel.is_group && channel.peer_id !== DELETED_PEER_ID && <InviteToServerItem userId={channel.peer_id} username={channel.peer_username} />}
      <MenuSeparator />
      <MenuItem icon={<X size={16} />} onSelect={() => onHide(channel.id)}>{t('Close conversation')}</MenuItem>
    </Menu>
  )
}
