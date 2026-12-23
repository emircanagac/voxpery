import { t } from '../i18n'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { Copy, Edit3, EyeOff, Flag, Link2, MoreHorizontal, Pin, PinOff, Reply, Smile, Trash2 } from 'lucide-react'
import { useCompactLayout } from '../hooks/useCompactLayout'
import { handleMenuKeyboardNavigation } from '../menuKeyboardNavigation'

type MessageInlineActionsProps = {
  messageId: string
  currentUserId?: string | null
  authorUserId?: string | null
  canModerate?: boolean
  canReact?: boolean
  onToggleReactionPicker?: (messageId: string, anchorEl: HTMLButtonElement) => void
  reactionPickerOpen?: boolean
  canPin?: boolean
  isPinned?: boolean
  onPin?: (messageId: string) => void
  onUnpin?: (messageId: string) => void
  onReply?: () => void
  onReport?: () => void
  onEdit?: () => void
  onDelete?: () => void
  /** "Copy text" in the menu; left out for messages without text. */
  onCopyText?: () => void
  /** "Copy message link" in the menu; server channel messages only. */
  onCopyLink?: () => void
  /** "Mark unread" in the menu: the channel is unread from this message on. */
  onMarkUnread?: () => void
  children?: ReactNode
  containerRef?: Ref<HTMLDivElement>
}

type MenuAction = { key: string; label: string; icon: ReactNode; run: () => void; danger?: boolean }

/**
 * Hover bar of a message: react, reply, edit (own messages) and "More message actions". The menu
 * holds, in this order, Copy text, Copy message link, Pin, Mark unread, Report and Delete (red,
 * last). Phones show no bar, so their menu starts with react, reply and edit.
 */
export default function MessageInlineActions({
  messageId,
  currentUserId,
  authorUserId,
  canModerate = false,
  canReact = false,
  onToggleReactionPicker,
  reactionPickerOpen = false,
  canPin = false,
  isPinned = false,
  onPin,
  onUnpin,
  onReply,
  onReport,
  onEdit,
  onDelete,
  onCopyText,
  onCopyLink,
  onMarkUnread,
  children,
  containerRef,
}: MessageInlineActionsProps) {
  const compactLayout = useCompactLayout()
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPosition, setMenuPosition] = useState<{ left: number; top: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  /** Only the keyboard moves the focus into the menu and back; the mouse leaves it where it is. */
  const openedByKeyboardRef = useRef(false)
  const isOwnMessage = !!authorUserId && authorUserId === currentUserId
  const canDelete = !!onDelete && (isOwnMessage || canModerate)
  const canEdit = !!onEdit && isOwnMessage
  const reactionAvailable = canReact && !!onToggleReactionPicker

  const closeMenu = () => {
    setMenuOpen(false)
    setMenuPosition(null)
  }

  const focusTrigger = () => triggerRef.current?.focus({ preventScroll: true })
  const focusFirstAction = () => menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })

  useEffect(() => {
    if (!menuOpen) return
    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && (triggerRef.current?.contains(target) || menuRef.current?.contains(target))) return
      closeMenu()
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      focusTrigger()
    }
    document.addEventListener('pointerdown', closeOnPointerDown)
    document.addEventListener('keydown', closeOnEscape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown)
      document.removeEventListener('keydown', closeOnEscape, true)
    }
  }, [menuOpen])

  useLayoutEffect(() => {
    if (!menuOpen) return
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!trigger || !menu) return

    const triggerRect = trigger.getBoundingClientRect()
    const menuRect = menu.getBoundingClientRect()
    const viewportPadding = 8
    const gap = 6
    const maxLeft = Math.max(viewportPadding, window.innerWidth - menuRect.width - viewportPadding)
    const left = Math.min(maxLeft, Math.max(viewportPadding, triggerRect.right - menuRect.width))
    const spaceAbove = triggerRect.top - viewportPadding
    const top = spaceAbove >= menuRect.height + gap
      ? triggerRect.top - menuRect.height - gap
      : Math.min(
          window.innerHeight - menuRect.height - viewportPadding,
          triggerRect.bottom + gap,
        )
    setMenuPosition({ left, top: Math.max(viewportPadding, top) })

    window.addEventListener('resize', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    return () => {
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
    }
  }, [menuOpen])

  // The menu can take the focus once it has its place; until then it is hidden.
  useEffect(() => {
    if (menuPosition && openedByKeyboardRef.current) focusFirstAction()
  }, [menuPosition])

  const menuActions: MenuAction[] = []
  if (compactLayout) {
    if (reactionAvailable) {
      menuActions.push({
        key: 'react', label: t('Add reaction'), icon: <Smile size={15} />,
        run: () => onToggleReactionPicker!(messageId, triggerRef.current!),
      })
    }
    if (onReply) menuActions.push({ key: 'reply', label: t('Reply'), icon: <Reply size={15} />, run: onReply })
    if (canEdit) menuActions.push({ key: 'edit', label: t('Edit'), icon: <Edit3 size={15} />, run: onEdit! })
  }
  if (onCopyText) menuActions.push({ key: 'copy-text', label: t('Copy text'), icon: <Copy size={15} />, run: onCopyText })
  if (onCopyLink) menuActions.push({ key: 'copy-link', label: t('Copy message link'), icon: <Link2 size={15} />, run: onCopyLink })
  if (canPin && !isPinned && onPin) menuActions.push({ key: 'pin', label: t('Pin message'), icon: <Pin size={15} />, run: () => onPin(messageId) })
  if (canPin && isPinned && onUnpin) menuActions.push({ key: 'unpin', label: t('Unpin message'), icon: <PinOff size={15} />, run: () => onUnpin(messageId) })
  if (onMarkUnread) menuActions.push({ key: 'unread', label: t('Mark unread'), icon: <EyeOff size={15} />, run: onMarkUnread })
  if (onReport) menuActions.push({ key: 'report', label: t('Report'), icon: <Flag size={15} />, run: onReport })
  if (canDelete) menuActions.push({ key: 'delete', label: t('Delete message'), icon: <Trash2 size={15} />, run: onDelete!, danger: true })

  if (!reactionAvailable && !onReply && !canEdit && menuActions.length === 0 && !children) {
    return null
  }

  return (
    <div className={`message-inline-actions${reactionPickerOpen || menuOpen ? ' is-visible' : ''}`} ref={containerRef}>
      {reactionAvailable && (
        <button
          type="button"
          className={`message-inline-action-btn message-inline-action-btn--reaction${reactionPickerOpen ? ' active' : ''}`}
          title={t('Add reaction')}
          aria-label={t('Add reaction')}
          onClick={(e) => {
            e.stopPropagation()
            onToggleReactionPicker!(messageId, e.currentTarget)
          }}
        >
          <Smile size={14} />
        </button>
      )}
      {onReply && (
        <button
          type="button"
          className="message-inline-action-btn message-inline-action-btn--reply"
          title={t('Reply')}
          aria-label={t('Reply')}
          onClick={(e) => {
            e.stopPropagation()
            onReply()
          }}
        >
          <Reply size={14} />
        </button>
      )}
      {canEdit && (
        <button
          type="button"
          className="message-inline-action-btn message-inline-action-btn--edit"
          title={t('Edit')}
          aria-label={t('Edit')}
          onClick={(e) => {
            e.stopPropagation()
            onEdit!()
          }}
        >
          <Edit3 size={14} />
        </button>
      )}
      {menuActions.length > 0 && (
        <button
          ref={triggerRef}
          type="button"
          className="message-inline-actions-mobile-trigger"
          title={t('More message actions')}
          aria-label={t('More message actions')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => {
            event.stopPropagation()
            // A click made with Enter or Space has no click count.
            openedByKeyboardRef.current = event.detail === 0
            setMenuOpen((open) => {
              if (open) setMenuPosition(null)
              return !open
            })
          }}
          onKeyDown={(event) => {
            if (!menuOpen || event.key !== 'ArrowDown') return
            event.preventDefault()
            focusFirstAction()
          }}
        >
          <MoreHorizontal size={compactLayout ? 16 : 14} />
        </button>
      )}
      {menuOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="message-mobile-actions-menu"
          role="menu"
          aria-label={t('Message actions')}
          onKeyDown={(event) => {
            handleMenuKeyboardNavigation(event)
            if (event.key !== 'Tab') return
            // Tab leaves the menu and goes on from the button that opened it.
            event.stopPropagation()
            focusTrigger()
            closeMenu()
          }}
          style={menuPosition
            ? { left: menuPosition.left, top: menuPosition.top }
            : { left: 0, top: 0, visibility: 'hidden' }}
        >
          {menuActions.map((action) => (
            <button
              key={action.key}
              type="button"
              role="menuitem"
              className={action.danger ? 'danger' : undefined}
              onClick={(event) => {
                event.stopPropagation()
                closeMenu()
                // Before the action, which may open a dialog that later gives the focus back here.
                if (event.detail === 0) focusTrigger()
                action.run()
              }}
            >
              {action.icon}
              <span>{action.label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
      {children}
    </div>
  )
}
