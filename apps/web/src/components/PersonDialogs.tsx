import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { friendApi, serverApi, type Friend, type ServerRole } from '../api'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { blockPerson } from '../stores/blocks'
import { useToastStore } from '../stores/toast'
import ConfirmDialog from './ConfirmDialog'
import ModalSurface from './ModalSurface'
import ModerationDialog, { type ModerationKind } from './ModerationDialog'

type MemberDialog = { kind: 'roles' | 'kick' | 'ban' | 'timeout'; serverId: string; userId: string; username: string }
type BlockDialog = { kind: 'block'; userId: string; username: string; avatarUrl: string | null }
export type PersonDialog = MemberDialog | BlockDialog | { kind: 'remove-friend'; friend: Friend }

interface DialogProps<T> {
  dialog: T
  onClose: () => void
}

/** The questions a person menu leads to. */
export default function PersonDialogs({ dialog, onClose }: DialogProps<PersonDialog>) {
  return createPortal(
    dialog.kind === 'remove-friend' ? <RemoveFriend dialog={dialog} onClose={onClose} />
      : dialog.kind === 'block' ? <BlockPerson dialog={dialog} onClose={onClose} />
        : dialog.kind === 'roles' ? <ManageRoles dialog={dialog} onClose={onClose} />
          : <Moderate dialog={dialog} onClose={onClose} />,
    document.body,
  )
}

function BlockPerson({ dialog, onClose }: DialogProps<BlockDialog>) {
  const { userId, username, avatarUrl } = dialog
  const [blocking, setBlocking] = useState(false)

  const block = async () => {
    setBlocking(true)
    try {
      await blockPerson({ id: userId, username, avatar_url: avatarUrl }, useAuthStore.getState().token)
      const store = useAppStore.getState()
      store.setFriends(store.friends.filter((entry) => entry.id !== userId))
      onClose()
    } catch (error) {
      toastError(t('Could not block {{username}}', { username }), error, t('Try again.'))
      setBlocking(false)
    }
  }

  return (
    <ConfirmDialog
      title={t('Block {{username}}?', { username })}
      confirmLabel={t('Block')}
      disabled={blocking}
      onConfirm={() => void block()}
      onCancel={() => { if (!blocking) onClose() }}
    >
      <ul className="block-effects">
        <li>{t('You cannot send each other direct messages or friend requests. If you are friends, that ends.')}</li>
        <li>{t('In servers and groups their messages are folded; you can still open them.')}</li>
        <li>{t('In voice they are muted for you.')}</li>
      </ul>
      <p>{t('They are not told. You can unblock them at any time in Settings > Privacy & Data.')}</p>
    </ConfirmDialog>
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

function Moderate({ dialog, onClose }: DialogProps<MemberDialog>) {
  const { serverId, userId, username } = dialog
  const kind = dialog.kind as ModerationKind

  const confirm = async (reason: string, minutes: number) => {
    const { token } = useAuthStore.getState()
    try {
      if (kind === 'timeout') {
        await serverApi.timeoutMember(serverId, userId, token, { duration_minutes: minutes, reason: reason || null })
        useToastStore.getState().pushToast({
          level: 'info',
          title: t('Member timed out'),
          message: t('They cannot send messages or join voice until the timeout expires.'),
        })
        return null
      }
      if (kind === 'kick') await serverApi.kickMember(serverId, userId, token, reason || undefined)
      else await serverApi.banMember(serverId, userId, token, reason || undefined)
    } catch (error) {
      const fallback = kind === 'timeout' ? t('Could not timeout member.') : kind === 'kick' ? t('Could not kick member.') : t('Could not ban member.')
      return error instanceof Error ? t(error.message) : fallback
    }
    // Done; the server tells the list as well when this reload fails.
    await refreshMembers(serverId).catch(() => {})
    return null
  }

  return <ModerationDialog kind={kind} serverId={serverId} member={{ userId, username }} onConfirm={confirm} onClose={onClose} />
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
