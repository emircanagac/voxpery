import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { useCloseOnBack } from '../hooks/useCloseOnBack'
import { useCompactLayout } from '../hooks/useCompactLayout'
import { focusMenuAction, handleMenuKeyboardNavigation, isMenuNavigationKey } from '../menuKeyboardNavigation'
import useViewportMenu, { type MenuAnchor } from '../useViewportMenu'

export type { MenuAnchor }

interface MenuScope {
  id: string
  listbox: boolean
  /** Closes the whole menu, then runs the action. */
  choose: (event: ReactMouseEvent, action: () => void) => void
  openSubmenu: string | null
  /** Opens a submenu, or closes the open one with null; the pointer does it after a short rest. */
  showSubmenu: (id: string | null, delay?: number) => void
}

const MenuContext = createContext<MenuScope | null>(null)

function useMenu() {
  const menu = useContext(MenuContext)
  if (!menu) throw new Error('Menu parts must be inside a Menu')
  return menu
}

/** Menus belong to the page, but only the fullscreen element is visible while there is one. */
const menuLayer = () => document.fullscreenElement ?? document.body

interface MenuProps {
  anchor: MenuAnchor
  label: string
  id?: string
  className?: string
  /** A list of values, as in a select, instead of actions. */
  listbox?: boolean
  onClose: () => void
  children: ReactNode
}

/**
 * The one menu of the app: right-click menus and the ones that a button opens. It stays inside the
 * window, closes on Escape, Tab, scrolling or a press elsewhere, and gives the focus back.
 */
export default function Menu({ anchor, label, id, className, listbox = false, onClose, children }: MenuProps) {
  const ownId = useId()
  const { ref, style } = useViewportMenu(anchor)
  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null)
  const submenuTimer = useRef(0)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useCloseOnBack(onClose)
  const { trigger, keyboard, toggles } = anchor
  const placed = style.visibility !== 'hidden'

  // Only the keyboard moves the focus into the menu; the mouse leaves it where it is.
  useEffect(() => {
    if (!placed || !keyboard) return
    const menu = ref.current
    const chosen = menu?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"], [aria-selected="true"]')
    if (chosen) chosen.focus({ preventScroll: true })
    else if (menu) focusMenuAction(menu, 'Home')
  }, [placed, keyboard, ref])

  useEffect(() => {
    const own = (target: EventTarget | null) => target instanceof Element && !!target.closest(`[data-menu-layer="${CSS.escape(ownId)}"]`)
    const close = () => onCloseRef.current()
    const onPointerDown = (event: PointerEvent) => {
      if (own(event.target) || (toggles && trigger.contains(event.target as Node))) return
      close()
    }
    // Only when the menu's own place moves; a new message in the chat does not close a menu elsewhere.
    const onScroll = (event: Event) => { if (event.target instanceof Node && event.target.contains(trigger)) close() }
    const onKeyDown = (event: KeyboardEvent) => {
      const inside = own(event.target)
      if (event.key === 'Escape') {
        // An open submenu closes first, and only itself.
        if (inside && !ref.current?.contains(event.target as Node)) return
        event.preventDefault()
        event.stopPropagation()
        close()
        trigger.focus({ preventScroll: true })
      } else if (event.key === 'Tab') {
        // Tab goes on from what opened the menu.
        if (inside) trigger.focus({ preventScroll: true })
        event.stopPropagation()
        close()
      } else if (!inside && ref.current && isMenuNavigationKey(event)) {
        event.preventDefault()
        event.stopPropagation()
        focusMenuAction(ref.current, event.key)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', close)
    }
  }, [ownId, ref, toggles, trigger])
  useEffect(() => () => window.clearTimeout(submenuTimer.current), [])

  const scope = useMemo<MenuScope>(() => ({
    id: ownId,
    listbox,
    choose: (event, action) => {
      // Before the action, which may open a dialog that later gives the focus back here.
      if (event.detail === 0) trigger.focus({ preventScroll: true })
      onCloseRef.current()
      action()
    },
    openSubmenu,
    showSubmenu: (next, delay = 0) => {
      window.clearTimeout(submenuTimer.current)
      if (delay) submenuTimer.current = window.setTimeout(() => setOpenSubmenu(next), delay)
      else setOpenSubmenu(next)
    },
  }), [listbox, openSubmenu, ownId, trigger])

  return createPortal(
    <MenuContext.Provider value={scope}>
      <div
        ref={ref}
        id={id}
        className={`menu${className ? ` ${className}` : ''}`}
        role={listbox ? 'listbox' : 'menu'}
        aria-label={label}
        data-menu-layer={ownId}
        style={style}
        onKeyDown={handleMenuKeyboardNavigation}
        onMouseDown={keepFocus}
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}
      >
        {children}
      </div>
    </MenuContext.Provider>,
    menuLayer(),
  )
}

/** A click on an action must not take the focus from the message box or the row behind the menu. */
function keepFocus(event: ReactMouseEvent) {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
}

interface MenuItemProps {
  icon?: ReactNode
  children: ReactNode
  /** A second, quieter line. */
  detail?: ReactNode
  /** At the end of the row. */
  trailing?: ReactNode
  danger?: boolean
  disabled?: boolean
  /** One of several choices; the chosen one has a check mark. */
  selected?: boolean
  /** A choice of its own that is on or off. */
  checked?: boolean
  /** Runs without closing the menu, for switches. */
  staysOpen?: boolean
  title?: string
  ariaLabel?: string
  onSelect: () => void
}

export function MenuItem({ icon, children, detail, trailing, danger, disabled, selected, checked, staysOpen, title, ariaLabel, onSelect }: MenuItemProps) {
  const menu = useMenu()
  const inSubmenu = useContext(SubmenuContext)
  const isOn = selected ?? checked
  const role = checked !== undefined ? 'menuitemcheckbox' : selected !== undefined ? 'menuitemradio' : 'menuitem'
  return (
    <button
      type="button"
      className={`menu-item${danger ? ' danger' : ''}`}
      role={menu.listbox ? 'option' : role}
      aria-checked={menu.listbox ? undefined : isOn}
      aria-selected={menu.listbox ? !!selected : undefined}
      tabIndex={-1}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      onPointerEnter={inSubmenu ? undefined : () => menu.showSubmenu(null, 150)}
      onClick={(event) => {
        event.stopPropagation()
        if (staysOpen) onSelect()
        else menu.choose(event, onSelect)
      }}
    >
      {icon && <span className="menu-item-icon" aria-hidden="true">{icon}</span>}
      <span className="menu-item-text">
        <span className="menu-item-label">{children}</span>
        {detail && <span className="menu-item-detail">{detail}</span>}
      </span>
      {trailing}
      {isOn && <Check className="menu-item-check" size={16} aria-hidden="true" />}
    </button>
  )
}

export function MenuSeparator() {
  return <div className="menu-separator" role="separator" />
}

/** Actions under a small heading. */
export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="menu-group">
      <div className="menu-heading" id={id}>{label}</div>
      {children}
    </div>
  )
}

/** Who the menu is about. */
export function MenuHeader({ picture, name, detail }: { picture: ReactNode; name: string; detail?: ReactNode }) {
  return (
    <div className="menu-header">
      {picture}
      <div className="menu-header-text">
        <strong>{name}</strong>
        {detail && <span>{detail}</span>}
      </div>
    </div>
  )
}

/** Short ways in one row, moved through with the left and right keys too. */
export function MenuTiles({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className="menu-tiles"
      role="group"
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        const tiles = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
        const next = tiles[tiles.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowRight' ? 1 : -1)]
        if (!next) return
        event.preventDefault()
        event.stopPropagation()
        next.focus()
      }}
    >
      {children}
    </div>
  )
}

export function MenuTile({ icon, label, iconOnly, disabled, onSelect }: { icon: ReactNode; label: string; iconOnly?: boolean; disabled?: boolean; onSelect: () => void }) {
  const menu = useMenu()
  return (
    <button
      type="button"
      className="menu-tile"
      role="menuitem"
      tabIndex={-1}
      disabled={disabled}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      onPointerEnter={() => menu.showSubmenu(null, 150)}
      onClick={(event) => { event.stopPropagation(); menu.choose(event, onSelect) }}
    >
      <span className="menu-tile-icon" aria-hidden="true">{icon}</span>
      {!iconOnly && <span>{label}</span>}
    </button>
  )
}

const SubmenuContext = createContext(false)

/** A row that opens more choices: beside it, or under it on phones. */
export function Submenu({ icon, label, disabled, danger, children }: { icon?: ReactNode; label: string; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  const menu = useMenu()
  const compact = useCompactLayout()
  const id = useId()
  const [row, setRow] = useState<HTMLButtonElement | null>(null)
  const [byKeyboard, setByKeyboard] = useState(false)
  const open = menu.openSubmenu === id

  const openByKeyboard = (event: ReactKeyboardEvent | ReactMouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    setByKeyboard(true)
    menu.showSubmenu(id)
  }

  return (
    <>
      <button
        ref={setRow}
        type="button"
        className={`menu-item${danger ? ' danger' : ''}${open ? ' is-open' : ''}`}
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        tabIndex={-1}
        disabled={disabled}
        onPointerEnter={(event) => {
          if (compact || event.pointerType === 'touch' || open) return
          setByKeyboard(false)
          menu.showSubmenu(id, 100)
        }}
        onKeyDown={(event) => { if (event.key === 'ArrowRight' && !open) openByKeyboard(event) }}
        onClick={(event) => {
          if (compact && open) {
            event.stopPropagation()
            menu.showSubmenu(null)
          } else if (event.detail === 0) openByKeyboard(event)
          else {
            event.stopPropagation()
            menu.showSubmenu(id)
          }
        }}
      >
        {icon && <span className="menu-item-icon" aria-hidden="true">{icon}</span>}
        <span className="menu-item-text"><span className="menu-item-label">{label}</span></span>
        {compact ? <ChevronDown className="menu-item-check" size={16} aria-hidden="true" /> : <ChevronRight className="menu-item-check" size={16} aria-hidden="true" />}
      </button>
      {open && row && (
        <SubmenuContext.Provider value>
          {compact
            ? <div id={id} className="menu-inline" role="menu" aria-label={label}>{children}</div>
            : <SubmenuPanel id={id} row={row} label={label} keyboard={byKeyboard}>{children}</SubmenuPanel>}
        </SubmenuContext.Provider>
      )}
    </>
  )
}

function SubmenuPanel({ id, row, label, keyboard, children }: { id: string; row: HTMLButtonElement; label: string; keyboard: boolean; children: ReactNode }) {
  const menu = useMenu()
  const anchor = useMemo<MenuAnchor>(() => ({ trigger: row, side: 'beside' }), [row])
  const { ref, style } = useViewportMenu(anchor)
  const placed = style.visibility !== 'hidden'
  useEffect(() => {
    if (placed && keyboard && ref.current) focusMenuAction(ref.current, 'Home')
  }, [placed, keyboard, ref])
  return createPortal(
    <div
      ref={ref}
      id={id}
      className="menu"
      role="menu"
      aria-label={label}
      data-menu-layer={menu.id}
      style={style}
      onPointerEnter={() => menu.showSubmenu(id)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          row.focus({ preventScroll: true })
          menu.showSubmenu(null)
        } else handleMenuKeyboardNavigation(event)
      }}
    >
      {children}
    </div>,
    menuLayer(),
  )
}
