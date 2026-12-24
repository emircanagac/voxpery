import { t } from '../i18n'
import { useEffect, useId, useRef, useState } from 'react'
import { LogIn, Plus } from 'lucide-react'
import { handleMenuKeyboardNavigation } from '../menuKeyboardNavigation'

interface ServerAddMenuProps {
  onCreateServer: (trigger: HTMLElement) => void
  onJoinServer: (trigger: HTMLElement) => void
}

/** The "+" under the server list: create a server, or join one with an invite. */
export default function ServerAddMenu({ onCreateServer, onJoinServer }: ServerAddMenuProps) {
  const [position, setPosition] = useState<{ left: number; bottom: number } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const open = position !== null

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const close = () => setPosition(null)
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const toggle = () => {
    const rect = buttonRef.current?.getBoundingClientRect()
    setPosition(open || !rect ? null : { left: rect.left, bottom: window.innerHeight - rect.top + 8 })
  }

  const choose = (action: (trigger: HTMLElement) => void) => {
    setPosition(null)
    if (buttonRef.current) action(buttonRef.current)
  }

  return (
    <div className="server-sidebar-actions">
      <button
        ref={buttonRef}
        type="button"
        className={`server-icon server-add${open ? ' is-open' : ''}`}
        onClick={toggle}
        title={t('Add a server')}
        aria-label={t('Add a server')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
      {position && (
        <div
          ref={menuRef}
          id={menuId}
          className="server-add-menu"
          role="menu"
          aria-label={t('Add a server')}
          style={position}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'Tab') {
              event.preventDefault()
              event.stopPropagation()
              setPosition(null)
              buttonRef.current?.focus()
              return
            }
            handleMenuKeyboardNavigation(event)
          }}
        >
          <button type="button" role="menuitem" className="server-add-menu-item" onClick={() => choose(onCreateServer)}>
            <span className="server-add-menu-icon" aria-hidden="true"><Plus size={17} /></span>
            <span className="server-add-menu-text">
              <strong>{t('Create a server')}</strong>
              <span>{t('Start your own')}</span>
            </span>
          </button>
          <button type="button" role="menuitem" className="server-add-menu-item" onClick={() => choose(onJoinServer)}>
            <span className="server-add-menu-icon" aria-hidden="true"><LogIn size={17} /></span>
            <span className="server-add-menu-text">
              <strong>{t('Join with an invite')}</strong>
              <span>{t('Paste an invite link')}</span>
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
