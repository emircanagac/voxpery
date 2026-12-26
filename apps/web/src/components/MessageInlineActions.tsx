import { t } from '../i18n'
import { Fragment, useRef, useState, type ReactNode, type Ref } from 'react'
import { Copy, Edit3, Flag, Link2, MailOpen, MoreHorizontal, Pin, PinOff, Reply, Smile, Trash2 } from 'lucide-react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { COMPACT_LAYOUT_MEDIA_QUERY } from '../layout'
import { buttonAnchor } from '../menuAnchor'
import Menu, { MenuItem, MenuSeparator, MenuTile, MenuTiles, type MenuAnchor } from './Menu'

const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🔥']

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
  /** Set while the message itself was right-clicked: the menu opens there, with quick reactions on top. */
  contextAnchor?: MenuAnchor | null
  onContextMenuClose?: () => void
  onQuickReaction?: (emoji: string) => void
  children?: ReactNode
  containerRef?: Ref<HTMLDivElement>
}

type MenuAction = { key: string; label: string; icon: ReactNode; run: () => void; danger?: boolean; separated?: boolean }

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
  contextAnchor = null,
  onContextMenuClose,
  onQuickReaction,
  children,
  containerRef,
}: MessageInlineActionsProps) {
  const oneButton = useMediaQuery(`${COMPACT_LAYOUT_MEDIA_QUERY}, (hover: none)`)
  const [ownAnchor, setOwnAnchor] = useState<MenuAnchor | null>(null)
  const anchor = contextAnchor ?? ownAnchor
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const isOwnMessage = !!authorUserId && authorUserId === currentUserId
  const canDelete = !!onDelete && (isOwnMessage || canModerate)
  const canEdit = !!onEdit && isOwnMessage
  const reactionAvailable = canReact && !!onToggleReactionPicker

  const closeMenu = () => {
    setOwnAnchor(null)
    if (contextAnchor) onContextMenuClose?.()
  }

  const menuActions: MenuAction[] = []
  // Phones and tablets show no bar, and a right-click menu stands on its own.
  if (oneButton || contextAnchor) {
    if (reactionAvailable) {
      menuActions.push({
        key: 'react', label: t('Add reaction'), icon: <Smile size={16} />,
        run: () => { if (triggerRef.current) onToggleReactionPicker!(messageId, triggerRef.current) },
      })
    }
    if (onReply) menuActions.push({ key: 'reply', label: t('Reply'), icon: <Reply size={16} />, run: onReply })
    if (canEdit) menuActions.push({ key: 'edit', label: t('Edit'), icon: <Edit3 size={16} />, run: onEdit! })
  }
  if (onCopyText) menuActions.push({ key: 'copy-text', label: t('Copy text'), icon: <Copy size={16} />, run: onCopyText })
  if (onCopyLink) menuActions.push({ key: 'copy-link', label: t('Copy message link'), icon: <Link2 size={16} />, run: onCopyLink })
  if (canPin && !isPinned && onPin) menuActions.push({ key: 'pin', label: t('Pin message'), icon: <Pin size={16} />, run: () => onPin(messageId) })
  if (canPin && isPinned && onUnpin) menuActions.push({ key: 'unpin', label: t('Unpin message'), icon: <PinOff size={16} />, run: () => onUnpin(messageId) })
  if (onMarkUnread) menuActions.push({ key: 'unread', label: t('Mark unread'), icon: <MailOpen size={16} />, run: onMarkUnread })
  if (onReport) menuActions.push({ key: 'report', label: t('Report'), icon: <Flag size={16} />, run: onReport, separated: true })
  if (canDelete) menuActions.push({ key: 'delete', label: t('Delete message…'), icon: <Trash2 size={16} />, run: onDelete!, danger: true, separated: !onReport })

  if (!reactionAvailable && !onReply && !canEdit && menuActions.length === 0 && !children) {
    return null
  }

  return (
    <div className={`message-inline-actions${reactionPickerOpen || anchor ? ' is-visible' : ''}`} ref={containerRef}>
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
          aria-expanded={!!ownAnchor}
          onClick={(event) => {
            event.stopPropagation()
            setOwnAnchor(ownAnchor ? null : buttonAnchor(event, { side: 'above', align: 'end' }))
          }}
        >
          <MoreHorizontal size={oneButton ? 16 : 14} />
        </button>
      )}
      {anchor && (
        <Menu anchor={anchor} label={t('Message actions')} onClose={closeMenu}>
          {contextAnchor && reactionAvailable && onQuickReaction && (
            <MenuTiles label={t('Quick reactions')}>
              {QUICK_REACTIONS.map((emoji) => (
                <MenuTile key={emoji} iconOnly icon={emoji} label={t('React with {{emoji}}', { emoji })} onSelect={() => onQuickReaction(emoji)} />
              ))}
            </MenuTiles>
          )}
          {menuActions.map((action) => (
            <Fragment key={action.key}>
              {action.separated && <MenuSeparator />}
              <MenuItem danger={action.danger} icon={action.icon} onSelect={action.run}>{action.label}</MenuItem>
            </Fragment>
          ))}
        </Menu>
      )}
      {children}
    </div>
  )
}
