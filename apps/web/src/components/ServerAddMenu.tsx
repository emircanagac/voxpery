import { t } from '../i18n'
import { useId, useState } from 'react'
import { LogIn, Plus } from 'lucide-react'
import { buttonAnchor } from '../menuAnchor'
import Menu, { MenuItem, type MenuAnchor } from './Menu'

interface ServerAddMenuProps {
  onCreateServer: (trigger: HTMLElement) => void
  onJoinServer: (trigger: HTMLElement) => void
}

/** The "+" under the server list: create a server, or join one with an invite. */
export default function ServerAddMenu({ onCreateServer, onJoinServer }: ServerAddMenuProps) {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const menuId = useId()

  return (
    <div className="server-sidebar-actions">
      <button
        type="button"
        className={`server-icon server-add${anchor ? ' is-open' : ''}`}
        onClick={(event) => setAnchor(anchor ? null : buttonAnchor(event, { side: 'above' }))}
        title={t('Add a server')}
        aria-label={t('Add a server')}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        aria-controls={anchor ? menuId : undefined}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
      {anchor && (
        <Menu anchor={anchor} id={menuId} label={t('Add a server')} onClose={() => setAnchor(null)}>
          <MenuItem icon={<Plus size={18} />} detail={t('Start your own')} onSelect={() => onCreateServer(anchor.trigger)}>{t('Create a server')}</MenuItem>
          <MenuItem icon={<LogIn size={18} />} detail={t('Paste an invite link')} onSelect={() => onJoinServer(anchor.trigger)}>{t('Join with an invite')}</MenuItem>
        </Menu>
      )}
    </div>
  )
}
