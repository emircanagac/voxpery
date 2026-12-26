import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { friendApi, serverApi, type Friend, type ServerRole } from '../api'
import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useToastStore } from '../stores/toast'
import AutoGrowTextarea from './AutoGrowTextarea'
import ModalSurface from './ModalSurface'

type MemberDialog = { kind: 'roles' | 'kick' | 'ban' | 'timeout'; serverId: string; userId: string; username: string }
export type PersonDialog = MemberDialog | { kind: 'remove-friend'; friend: Friend }

interface DialogProps<T> {
  dialog: T
  onClose: () => void
}

/** The questions a person menu leads to. */
export default function PersonDialogs({ dialog, onClose }: DialogProps<PersonDialog>) {
  return createPortal(
    dialog.kind === 'remove-friend' ? <RemoveFriend dialog={dialog} onClose={onClose} />
      : dialog.kind === 'roles' ? <ManageRoles dialog={dialog} onClose={onClose} />
        : <Moderate dialog={dialog} onClose={onClose} />,
    document.body,
  )
}

/** Reloads the member list the viewer is looking at after a change. */
async function refreshMembers(serverId: string) {
  const detail = await serverApi.get(serverId, useAuthStore.getState().token)
  const store = useAppStore.getState()
  store.setMembersForServer(serverId, detail.members)
  if (store.activeServerId === serverId) store.setMembers(detail.members)
}

function toastError(title: string, error: unknown, fallback: string) {
  useToastStore.getState().pushToast({ level: 'error', title, message: error instanceof Error ? error.message : fallback })
}

function moderationTexts(kind: 'kick' | 'ban' | 'timeout') {
  if (kind === 'kick') return {
    title: t('Kick member'), action: t('Kick user'), failed: t('Kick failed'), fallback: t('Could not kick member.'),
    text: (name: string) => tRich('Kick {{name}}? They will be removed from the server.', { name: <strong>{name}</strong> }),
  }
  if (kind === 'ban') return {
    title: t('Ban member'), action: t('Ban user'), failed: t('Ban failed'), fallback: t('Could not ban member.'),
    text: (name: string) => tRich('Ban {{name}}? They will be removed and blocked from rejoining.', { name: <strong>{name}</strong> }),
  }
  return {
    title: t('Timeout member'), action: t('Timeout user'), failed: t('Timeout failed'), fallback: t('Could not timeout member.'),
    text: (name: string) => tRich('Timeout {{name}} from sending messages and talking in voice. If they are in a voice channel, they are disconnected.', { name: <strong>{name}</strong> }),
  }
}

function Moderate({ dialog, onClose }: DialogProps<MemberDialog>) {
  const { serverId, userId, username } = dialog
  const kind = dialog.kind as 'kick' | 'ban' | 'timeout'
  const texts = moderationTexts(kind)
  const [reason, setReason] = useState('')
  const [minutes, setMinutes] = useState(60)

  const confirm = async () => {
    const { token } = useAuthStore.getState()
    try {
      if (kind === 'timeout') {
        await serverApi.timeoutMember(serverId, userId, token, { duration_minutes: minutes, reason: reason.trim() || null })
        useToastStore.getState().pushToast({
          level: 'info',
          title: t('Member timed out'),
          message: t('They cannot send messages or join voice until the timeout expires.'),
        })
        onClose()
        return
      }
      onClose()
      if (kind === 'kick') await serverApi.kickMember(serverId, userId, token, reason.trim() || undefined)
      else await serverApi.banMember(serverId, userId, token, reason.trim() || undefined)
      await refreshMembers(serverId)
    } catch (error) {
      toastError(texts.failed, error, texts.fallback)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <ModalSurface name={texts.title} className="modal confirm-modal" onClick={(event) => event.stopPropagation()} onEscape={onClose}>
        <h2>{texts.title}</h2>
        <p className="person-dialog-text">{texts.text(username)}</p>
        {kind === 'timeout' && (
          <div className="form-group">
            <label htmlFor="member-timeout-duration">{t('Duration')}</label>
            <select id="member-timeout-duration" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
              <option value={5}>{t('5 minutes')}</option>
              <option value={60}>{t('1 hour')}</option>
              <option value={1440}>{t('24 hours')}</option>
              <option value={10080}>{t('7 days')}</option>
            </select>
          </div>
        )}
        <div className="form-group">
          <label htmlFor="member-moderation-reason">{t('Reason')}</label>
          <AutoGrowTextarea
            id="member-moderation-reason"
            value={reason}
            maxLength={500}
            rows={3}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('Optional moderation note')}
          />
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="button" className="btn btn-danger" onClick={() => void confirm()}>{texts.action}</button>
        </div>
      </ModalSurface>
    </div>
  )
}

function ManageRoles({ dialog, onClose }: DialogProps<MemberDialog>) {
  const { serverId, userId, username } = dialog
  const token = useAuthStore((state) => state.token)
  const [roles, setRoles] = useState<ServerRole[] | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([serverApi.listRoles(serverId, token), serverApi.listMemberRoles(serverId, userId, token)])
      .then(([serverRoles, memberRoles]) => {
        if (!active) return
        setRoles(serverRoles)
        setSelected(new Set(memberRoles))
      })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [serverId, token, userId])

  const save = async () => {
    setSaving(true)
    try {
      await serverApi.updateMemberRoles(serverId, userId, [...selected], token)
      await refreshMembers(serverId)
      onClose()
    } catch (error) {
      toastError(t('Could not save the roles'), error, t('Try again.'))
      setSaving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <ModalSurface name={t('Manage roles for {{username}}', { username })} className="modal person-roles" onClick={(event) => event.stopPropagation()} onEscape={onClose}>
        <h2>{t('Manage roles')}</h2>
        <p className="person-dialog-text">{username}</p>
        {failed ? <p className="person-dialog-text" role="alert">{t('Could not load the roles. Try again.')}</p>
          : !roles ? <p className="person-dialog-text">{t('Loading roles…')}</p>
            : roles.length === 0 ? <p className="person-dialog-text">{t('No roles in this server yet. Create roles in Server Settings > Roles.')}</p>
              : (
                <div className="person-roles-list">
                  {roles.map((role) => (
                    <label key={role.id}>
                      <input
                        type="checkbox"
                        checked={selected.has(role.id)}
                        onChange={(event) => {
                          const next = new Set(selected)
                          if (event.target.checked) next.add(role.id)
                          else next.delete(role.id)
                          setSelected(next)
                        }}
                      />
                      <span>{role.name}</span>
                    </label>
                  ))}
                </div>
              )}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={!roles || saving} onClick={() => void save()}>{t('Save')}</button>
        </div>
      </ModalSurface>
    </div>
  )
}

function RemoveFriend({ dialog, onClose }: DialogProps<{ kind: 'remove-friend'; friend: Friend }>) {
  const { friend } = dialog
  const [removing, setRemoving] = useState(false)
  const close = () => { if (!removing) onClose() }

  const remove = async () => {
    setRemoving(true)
    try {
      await friendApi.remove(friend.id, useAuthStore.getState().token)
      const store = useAppStore.getState()
      store.setFriends(store.friends.filter((entry) => entry.id !== friend.id))
      onClose()
    } catch (error) {
      toastError(t('Remove failed'), error, t('Could not remove friend.'))
      setRemoving(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={close}>
      <ModalSurface name={t('Remove friend')} className="modal confirm-modal" onClick={(event) => event.stopPropagation()} onEscape={close}>
        <h2>{t('Remove friend?')}</h2>
        <p>{t('This will remove {{username}} from your friends list.', { username: friend.username })}</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={removing}>{t('Cancel')}</button>
          <button type="button" className="btn btn-danger" onClick={() => void remove()} disabled={removing}>
            {removing ? t('Removing…') : t('Remove')}
          </button>
        </div>
      </ModalSurface>
    </div>
  )
}
