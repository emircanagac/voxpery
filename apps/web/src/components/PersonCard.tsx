import type { ReactNode } from 'react'
import { formatDate } from '../dateFormat'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import PersonAvatar from './PersonAvatar'

/** Photo and name of the person a window is about, a line under the name and a word at the end. */
export function PersonCard({ username, avatarUrl, status, nameColor, detail, end }: {
  username: string
  avatarUrl?: string | null
  status?: string | null
  nameColor?: string | null
  detail?: ReactNode
  end?: ReactNode
}) {
  return (
    <div className="person-card">
      <PersonAvatar username={username} avatarUrl={avatarUrl} status={status} />
      <span className="person-card__copy">
        <strong style={nameColor ? { color: nameColor } : undefined}>{username}</strong>
        {detail && <small>{detail}</small>}
      </span>
      {end && <span className="person-card__end">{end}</span>}
    </div>
  )
}

/** The same card for a member: since when they are here, and their role. */
export function MemberCard({ serverId, userId, username, avatarUrl, nameColor, withoutRole }: {
  serverId: string
  userId: string
  username: string
  avatarUrl?: string | null
  nameColor?: string | null
  /** The window itself shows the roles. */
  withoutRole?: boolean
}) {
  const member = useAppStore((state) => state.membersByServerId[serverId]?.find((entry) => entry.user_id === userId))
  const isOwner = useAppStore((state) => state.servers.some((server) => server.id === serverId && server.owner_id === userId))
  const serverName = useAppStore((state) => state.servers.find((server) => server.id === serverId)?.name)
  const role = isOwner ? t('Owner') : member?.roles?.[0]
  return (
    <PersonCard
      username={username}
      avatarUrl={member?.avatar_url ?? avatarUrl}
      status={member ? member.status : undefined}
      nameColor={nameColor}
      detail={member?.server_joined_at && serverName
        ? t('In {{server}} since {{date}}', { server: serverName, date: formatDate(member.server_joined_at) })
        : undefined}
      end={!withoutRole && role && (
        <span className="person-card__role">
          {!isOwner && member?.role_color && <i style={{ backgroundColor: member.role_color }} aria-hidden="true" />}
          {role}
        </span>
      )}
    />
  )
}
