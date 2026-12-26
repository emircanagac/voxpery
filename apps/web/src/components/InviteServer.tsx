import type { ReactNode } from 'react'
import { Users } from 'lucide-react'
import { resolveServerIconUrl } from '../api'
import { t } from '../i18n'
import { serverColor } from '../serverLetters'
import type { ServerInvitePreview } from '../types'
import ServerPicture from './ServerPicture'

/** The server side of an invite, in the server's own colors: its blurred picture, or its letter color. */
export default function InviteServer({ server, name }: {
  server: Pick<ServerInvitePreview, 'id' | 'name' | 'icon_url' | 'icon_grant' | 'description' | 'member_count'>
  /** The name's element: a heading on the invite page, plain text in the settings preview. */
  name: ReactNode
}) {
  const url = resolveServerIconUrl(server.icon_url, server.icon_grant)
  const count = server.member_count
  return (
    <div className="invite-server" style={{ backgroundColor: serverColor(server.id) }}>
      {url && <img src={url} alt="" className="invite-server__glow" />}
      <ServerPicture server={server} className="invite-server__picture" />
      <span>{t('You\'re invited to')}</span>
      {name}
      {server.description && <p>{server.description}</p>}
      <span className="invite-server__members">
        <Users size={14} aria-hidden="true" />
        {count === 1 ? t('{{count}} member', { count }) : t('{{count}} members', { count })}
      </span>
    </div>
  )
}
