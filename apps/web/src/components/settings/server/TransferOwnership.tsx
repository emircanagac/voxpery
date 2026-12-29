import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Crown } from 'lucide-react'
import { getAuthErrorMessage, serverApi } from '../../../api'
import type { MemberInfo, OwnershipTransfer } from '../../../api/contracts'
import { signInWithGoogleAgain } from '../../../googleReauth'
import { t } from '../../../i18n'
import { tRich } from '../../../i18nRich'
import { useAuthStore } from '../../../stores/auth'
import { useSocketStore } from '../../../stores/socket'
import { timeLeft } from '../../../timeLeft'
import type { Server } from '../../../types'
import ConfirmDialog from '../../ConfirmDialog'
import PersonAvatar from '../../PersonAvatar'
import { SettingsButton, SettingsError, SettingsRow } from '../SettingsParts'

/** Handing the server to a member: pick, confirm with the password, and wait until they accept. */
export default function TransferOwnership({ server, members }: { server: Server; members: MemberInfo[] }) {
  const token = useAuthStore((state) => state.token)
  const user = useAuthStore((state) => state.user)
  const subscribe = useSocketStore((state) => state.subscribe)
  // undefined while loading, null without an open offer.
  const [open, setOpen] = useState<OwnershipTransfer | null | undefined>(undefined)
  const [picked, setPicked] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => serverApi.ownershipTransfer(server.id, token)
    .then(setOpen)
    .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : t('Please try again.'))), [server.id, token])
  useEffect(() => {
    void load()
    return subscribe((event: unknown) => {
      const message = event as { type?: string; data?: { server_id?: string; user_id?: string } }
      // A member who leaves takes their offer along.
      if ((message.type === 'OwnershipTransferUpdated' || message.type === 'MemberLeft') && message.data?.server_id === server.id) void load()
    })
  }, [load, server.id, subscribe])

  const others = members.filter((member) => member.user_id !== user?.id && !member.is_bot)
    .sort((first, second) => (first.highest_role_position ?? Infinity) - (second.highest_role_position ?? Infinity) || first.username.localeCompare(second.username))
  const target = others.find((member) => member.user_id === picked) ?? null

  const withdraw = async () => {
    setError(null)
    try {
      await serverApi.cancelOwnershipTransfer(server.id, token)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Please try again.'))
    }
    await load()
  }

  return (
    <SettingsRow
      wrapControl
      icon={<Crown size={18} />}
      title={t('Transfer ownership')}
      description={t('Hand this server over to another member. You stay as a regular member and can leave afterwards.')}
      below={
        <>
          <SettingsError>{error}</SettingsError>
          {open && (
            <div className="ownership-pending" role="status">
              <PersonAvatar username={open.to_username} avatarUrl={members.find((member) => member.user_id === open.to_user_id)?.avatar_url} />
              <p>
                {tRich('Waiting for {{username}} to accept.', { username: <strong>{open.to_username}</strong> })}
                <span>{timeLeft(open.expires_at)}</span>
              </p>
              <SettingsButton tone="outline" onClick={() => void withdraw()}>{t('Withdraw offer')}</SettingsButton>
            </div>
          )}
          {open === null && (others.length === 0
            ? <p className="settings-row__desc">{t('Nobody else is a member yet.')}</p>
            : (
              <div className="ownership-pick">
                <span className="settings-filter ownership-pick__member">
                  {target && <PersonAvatar username={target.username} avatarUrl={target.avatar_url} />}
                  <select className={`settings-input ${target ? 'has-picture' : ''}`} aria-label={t('New owner')} value={target ? picked : ''} onChange={(event) => setPicked(event.target.value)}>
                    <option value="" disabled>{t('Choose a member')}</option>
                    {others.map((member) => (
                      <option key={member.user_id} value={member.user_id}>{member.roles?.[0] ? `${member.username} · ${member.roles[0]}` : member.username}</option>
                    ))}
                  </select>
                  <ChevronDown size={16} aria-hidden="true" />
                </span>
                <SettingsButton tone="outline" disabled={!target} onClick={() => setConfirming(true)}>{t('Transfer…')}</SettingsButton>
              </div>
            ))}
          {confirming && target && (
            <ConfirmTransfer server={server} target={target} onClose={() => setConfirming(false)} onOffered={(transfer) => { setConfirming(false); setPicked(''); setError(null); setOpen(transfer) }} />
          )}
        </>
      }
    />
  )
}

function ConfirmTransfer({ server, target, onClose, onOffered }: {
  server: Server
  target: MemberInfo
  onClose: () => void
  onOffered: (transfer: OwnershipTransfer) => void
}) {
  const token = useAuthStore((state) => state.token)
  const user = useAuthStore((state) => state.user)
  const googleOnly = user?.google_connected === true && user.has_password !== true
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [needsGoogle, setNeedsGoogle] = useState(false)
  const [busy, setBusy] = useState(false)

  const offer = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      onOffered(await serverApi.offerOwnership(server.id, target.user_id, googleOnly ? undefined : password, token))
    } catch (cause) {
      setNeedsGoogle(getAuthErrorMessage(cause).code === 'REAUTH_REQUIRED')
      setError(cause instanceof Error ? cause.message : t('Please try again.'))
      setBusy(false)
    }
  }

  return (
    <ConfirmDialog
      title={t('Transfer ownership')}
      confirmLabel={needsGoogle ? t('Sign in with Google') : t('Send offer')}
      disabled={busy || (!googleOnly && !password)}
      onCancel={onClose}
      onConfirm={() => void (needsGoogle ? signInWithGoogleAgain() : offer())}
    >
      <p>
        {tRich('{{username}} gets full control of {{name}} once they accept. You lose the owner\'s rights, and only {{username}} can give them back.', {
          username: <strong>{target.username}</strong>, name: <strong>{server.name}</strong>,
        })}
      </p>
      <SettingsError>{error}</SettingsError>
      {!googleOnly && (
        <form onSubmit={(event) => { event.preventDefault(); if (password) void offer() }}>
          <input className="settings-input" type="password" autoComplete="current-password" aria-label={t('Current password')} placeholder={t('Current password')} value={password} onChange={(event) => setPassword(event.target.value)} />
        </form>
      )}
    </ConfirmDialog>
  )
}
