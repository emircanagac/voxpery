import { t } from '../i18n'
import { useEffect, useRef } from 'react'
import { CalendarDays, CircleSlash, LogIn, MessageCircle, Settings, UserCheck, UserPlus, X } from 'lucide-react'
import AvatarImage from './AvatarImage'
import { useConnectionLost } from '../hooks/useConnectionLost'
import { useCloseOnBack } from '../hooks/useCloseOnBack'
import { useReadableTextColor } from '../hooks/useReadableTextColor'
import { formatDate } from '../dateFormat'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { knownBannerUrl, knownDmPeer, knownStatusMessage } from '../knownProfiles'
import { presenceLabel } from '../pages/homeSocialModel'
import { useStatusMessageText } from '../statusMessage'
import type { StatusMessage } from '../types'
import MemberNoteField from './MemberNoteField'
import MutualsList from './MutualsList'

export interface MemberProfileMember {
  user_id: string
  username: string
  role: string
  avatar_url?: string | null
  banner_url?: string | null
  about_me?: string | null
  status?: string | null
  status_message?: StatusMessage | null
  role_color?: string | null
  roles?: string[]
  account_created_at?: string | null
  server_joined_at?: string | null
}

interface MemberProfileDialogProps {
  member: MemberProfileMember
  isServerOwner: boolean
  onClose: () => void
  onEditProfile?: () => void
  /** Opened from "Add note": the note field takes the focus once it has loaded. */
  focusNote?: boolean
  actions?: {
    canSendDm: boolean
    canAddFriend: boolean
    /** A friend request already waits: theirs can be accepted here, the viewer's own cannot be sent again. */
    requestWaiting?: 'incoming' | 'outgoing'
    onSendDm?: () => void
    onAddFriend?: () => void
    /** The user blocked them; the button then lifts the block. */
    blocked?: boolean
    onBlock?: () => void
  }
}

function profileStatusLabel(status: string, connectionLost: boolean) {
  return status === 'invisible' ? t('Invisible') : presenceLabel(status, connectionLost)
}

function formatProfileDate(value?: string | null) {
  if (!value) return null
  return formatDate(value) || null
}

export default function MemberProfileDialog({ member, isServerOwner, onClose, actions, onEditProfile, focusNote }: MemberProfileDialogProps) {
  const currentUserId = useAuthStore((state) => state.user?.id)
  // The user's own status is known without a connection.
  const statusUnknown = useConnectionLost() && member.user_id !== currentUserId
  const readableTextColor = useReadableTextColor()
  // Messages and friend rows open the card with a short record; the lists know the banner.
  const listedBannerUrl = useAppStore((state) => knownBannerUrl(state, member.user_id))
  const bannerUrl = listedBannerUrl === undefined ? member.banner_url : listedBannerUrl
  // The lists hold what others see; the user's own message also shows to them while invisible.
  const ownStatusMessage = useAuthStore((state) => state.user?.status_message)
  const listedStatusMessage = useAppStore((state) => knownStatusMessage(state, member.user_id))
  const dmPeer = useAppStore((state) => knownDmPeer(state, member.user_id))
  const statusText = useStatusMessageText(member.user_id === currentUserId
    ? ownStatusMessage
    : listedStatusMessage === undefined ? member.status_message : listedStatusMessage)
  const roleColor = readableTextColor(member.role_color)
  const dialogRef = useRef<HTMLElement>(null)
  useCloseOnBack(onClose)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialogRef.current?.querySelector<HTMLElement>('button')?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled)') ?? [])
      if (buttons.length === 0) return
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus()
    }
  }, [])
  const baseRoleNormalized = member.role.trim().toLowerCase()
  const roleSet = new Set<string>()
  for (const roleName of member.roles ?? []) {
    const trimmed = roleName.trim()
    if (!trimmed) continue
    const normalized = trimmed.toLowerCase()
    if (normalized === 'owner' || normalized === baseRoleNormalized) continue
    roleSet.add(trimmed)
  }
  const roleLabels = Array.from(roleSet)
  const showBaseRoleBadge = baseRoleNormalized.length > 0
    && baseRoleNormalized !== 'member'
    && !(isServerOwner && baseRoleNormalized === 'owner')
  const aboutMe = (member.about_me ?? dmPeer?.peer_about_me)?.trim()
  const accountCreatedAt = formatProfileDate(member.account_created_at ?? dmPeer?.peer_account_created_at)
  const serverJoinedAt = formatProfileDate(member.server_joined_at)

  const status = member.status === 'online' || member.status === 'dnd' || member.status === 'invisible' ? member.status : 'offline'
  const canSendDm = Boolean(actions?.canSendDm && actions.onSendDm)
  const canAddFriend = Boolean(actions?.canAddFriend && actions.onAddFriend)
  const addFriendLabel = actions?.requestWaiting === 'incoming' ? t('Accept friend request')
    : actions?.requestWaiting ? t('Friend request sent') : t('Add friend')

  return (
    <div className="modal-overlay member-profile-dialog-overlay" onClick={onClose}>
      <section
        ref={dialogRef}
        className="member-profile-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-profile-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="member-profile-dialog-close"
          aria-label={t('Close profile')}
          title={t('Close profile')}
          onClick={onClose}
        >
          <X size={16} />
        </button>
        <div className="member-profile-top">
          <div className={`member-profile-banner${bannerUrl ? '' : ' is-plain'}`}>{bannerUrl && <AvatarImage url={bannerUrl} playing />}</div>
          <div className="member-profile-header">
            <div className="member-profile-identity">
              <div className={`member-profile-avatar avatar-status-${status}`}>
                {member.avatar_url ? (
                  <AvatarImage url={member.avatar_url} playing className="member-avatar-image" />
                ) : (
                  member.username.charAt(0).toUpperCase()
                )}
              </div>
              <div className="member-profile-meta">
                <div id="member-profile-dialog-title" className="member-profile-username">{member.username}</div>
                <div className="member-profile-status">{profileStatusLabel(status, statusUnknown)}</div>
                {statusText && <div className="member-profile-status-message">{statusText}</div>}
              </div>
            </div>
            {onEditProfile && (
              <div className="member-profile-actions">
                <button type="button" className="btn btn-primary member-profile-action" onClick={onEditProfile}><Settings size={16} />{t('Edit profile')}</button>
              </div>
            )}
            {actions && (canSendDm || canAddFriend || actions.onBlock) && (
              <div className="member-profile-actions" role="group" aria-label={t('Actions for {{username}}', { username: member.username })}>
                {actions.blocked && (
                  <button type="button" className="btn btn-secondary member-profile-action" onClick={actions.onBlock}>
                    <CircleSlash size={16} />
                    {t('Unblock')}
                  </button>
                )}
                {!actions.blocked && actions.onBlock && (
                  <button type="button" className="btn btn-secondary member-profile-action is-icon" aria-label={t('Block…')} title={t('Block…')} onClick={actions.onBlock}>
                    <CircleSlash size={18} />
                  </button>
                )}
                {canAddFriend && (
                  <button type="button" className="btn btn-secondary member-profile-action is-icon" aria-label={addFriendLabel} title={addFriendLabel} disabled={actions.requestWaiting === 'outgoing'} onClick={actions.onAddFriend}>
                    {actions.requestWaiting ? <UserCheck size={18} /> : <UserPlus size={18} />}
                  </button>
                )}
                {canSendDm && (
                  <button type="button" className="btn btn-primary member-profile-action" onClick={actions.onSendDm}>
                    <MessageCircle size={16} />
                    {t('Message')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="member-profile-body">
          {(isServerOwner || showBaseRoleBadge || roleLabels.length > 0) && (
            <ul className="member-profile-badges" aria-label={t('Roles in server')}>
              {isServerOwner && <li className="member-profile-badge is-owner">{t('Owner')}</li>}
              {[...(showBaseRoleBadge ? [member.role] : []), ...roleLabels].map((label) => (
                <li
                  key={label}
                  className="member-profile-badge"
                  style={roleColor ? { borderColor: roleColor, color: roleColor } : undefined}
                >
                  {label}
                </li>
              ))}
            </ul>
          )}
          {aboutMe && <div className="member-profile-about">{aboutMe}</div>}
          {(accountCreatedAt || serverJoinedAt) && (
            <div className="member-profile-dates">
              {accountCreatedAt && (
                <div className="member-profile-date">
                  <CalendarDays size={14} aria-hidden="true" />
                  <span>{t('On Voxpery since')}</span> <strong>{accountCreatedAt}</strong>
                </div>
              )}
              {serverJoinedAt && (
                <div className="member-profile-date">
                  <LogIn size={14} aria-hidden="true" />
                  <span>{t('Joined server')}</span> <strong>{serverJoinedAt}</strong>
                </div>
              )}
            </div>
          )}
          {!onEditProfile && member.user_id !== currentUserId && <MutualsList userId={member.user_id} />}
          {!onEditProfile && member.user_id !== currentUserId && (
            <MemberNoteField key={member.user_id} userId={member.user_id} username={member.username} autoFocus={focusNote} framed />
          )}
        </div>
      </section>
    </div>
  )
}
