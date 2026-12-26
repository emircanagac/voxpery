import { Mail } from 'lucide-react'
import { t } from '../i18n'
import { inviteToServer, serversToInviteTo } from '../serverInvites'
import { MenuItem, Submenu } from './Menu'
import ServerPicture from './ServerPicture'

/** "Invite to server" in the menu of a person or a conversation: the servers they are not in. */
export default function InviteToServerItem({ userId, username }: { userId: string; username: string }) {
  const servers = serversToInviteTo(userId)
  if (servers.length === 0) return null
  return (
    <Submenu icon={<Mail size={16} />} label={t('Invite to server')}>
      {servers.map((server) => (
        <MenuItem
          key={server.id}
          icon={<ServerPicture server={server} className="menu-server-picture" />}
          onSelect={() => { void inviteToServer(server, { id: userId, username }) }}
        >
          {server.name}
        </MenuItem>
      ))}
    </Submenu>
  )
}
