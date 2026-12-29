import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Copy, Link2, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { serverApi } from '../../../api'
import { t } from '../../../i18n'
import { resolveInviteBaseUrl } from '../../../inviteLinks'
import { useAppStore } from '../../../stores/app'
import { useAuthStore } from '../../../stores/auth'
import { useToastStore } from '../../../stores/toast'
import type { ServerInvite, ServerInvites } from '../../../api/contracts'
import { useSocketStore } from '../../../stores/socket'
import { timeLeft } from '../../../timeLeft'
import type { Server } from '../../../types'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsBox, SettingsButton, SettingsError } from '../SettingsParts'

const withoutScheme = (url: string) => url.replace(/^https?:\/\//, '')
const inviteUrl = (code: string) => `${resolveInviteBaseUrl()}/invite/${code}`

export default function ServerInviteBox({ server, canReset, startAtLimited = false }: {
  server: Server
  canReset: boolean
  /** Opened from "Limit time or uses": the choices for a limited link take the focus. */
  startAtLimited?: boolean
}) {
  const token = useAuthStore((state) => state.token)
  const pushToast = useToastStore((state) => state.pushToast)
  const subscribe = useSocketStore((state) => state.subscribe)
  const [copied, setCopied] = useState<'link' | 'code' | null>(null)
  const [resetting, setResetting] = useState(false)
  const link = inviteUrl(server.invite_code)
  const [invites, setInvites] = useState<ServerInvites | null>(null)

  useEffect(() => {
    if (!canReset) return
    let current = true
    const load = () => void serverApi.invites(server.id, token).then((list) => { if (current) setInvites(list) }).catch(() => {})
    load()
    // Someone who joins may have used up a link.
    const unsubscribe = subscribe((event: unknown) => {
      const message = event as { type?: string; data?: { server_id?: string } }
      if (message.type === 'MemberJoined' && message.data?.server_id === server.id) load()
    })
    return () => { current = false; unsubscribe() }
  }, [canReset, server.id, server.invite_code, subscribe, token])

  const copy = async (kind: 'link' | 'code') => {
    try {
      await navigator.clipboard.writeText(kind === 'link' ? link : server.invite_code)
      setCopied(kind)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      pushToast({
        level: 'error',
        title: t('Copy failed'),
        message: kind === 'link' ? t('Could not copy the invite link to your clipboard.') : t('Could not copy the invite code to your clipboard.'),
      })
    }
  }
  const reset = async () => {
    setResetting(false)
    try {
      const updated = await serverApi.rotateInvite(server.id, token)
      const store = useAppStore.getState()
      store.setServers(store.servers.map((item) => item.id === updated.id ? { ...item, invite_code: updated.invite_code } : item))
      pushToast({ level: 'info', title: t('Invite link reset'), message: t('The old invite link no longer works. Share the new one.') })
    } catch (error) {
      pushToast({ level: 'error', title: t('Could not reset the invite link'), message: error instanceof Error ? error.message : t('Please try again.') })
    }
  }

  return (
    <SettingsBox title={t('Invite people')} className="server-invites">
      <div className="server-invite-link">
        <Link2 size={16} aria-hidden="true" />
        <code>{withoutScheme(link)}</code>
        <SettingsButton tone="primary" onClick={() => void copy('link')}>
          {copied === 'link' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {copied === 'link' ? t('Copied') : t('Copy link')}
        </SettingsButton>
      </div>
      <div className="server-invites__foot">
        <p>
          {t('Anyone with this link can join.')}
          {!!invites?.invite_uses && <span> {t('Never expires')} · {joinedCount(invites.invite_uses)}</span>}
        </p>
        <SettingsButton tone="outline" onClick={() => void copy('code')}>{copied === 'code' ? t('Copied') : t('Copy short code')}</SettingsButton>
        {canReset && (
          <SettingsButton tone="outline" onClick={() => setResetting(true)}>
            <RotateCcw size={14} aria-hidden="true" />
            {t('Reset link')}
          </SettingsButton>
        )}
      </div>
      {canReset && invites && <LimitedInvites serverId={server.id} takeFocus={startAtLimited} invites={invites.invites} onChange={(list) => setInvites({ ...invites, invites: list })} />}
      {resetting && (
        <ConfirmDialog title={t('Reset invite link')} confirmLabel={t('Reset link')} onCancel={() => setResetting(false)} onConfirm={() => void reset()}>
          {t('The current link and code stop working right away. People who already joined stay.')}
        </ConfirmDialog>
      )}
    </SettingsBox>
  )
}

const joinedCount = (count: number) => count === 1 ? t('{{count}} person joined', { count }) : t('{{count}} people joined', { count })

/** "6 days left · 3 of 10 used". */
function inviteState(invite: ServerInvite) {
  const uses = invite.max_uses === null
    ? joinedCount(invite.uses)
    : t('{{uses}} of {{limit}} used', { uses: invite.uses, limit: invite.max_uses })
  return `${invite.expires_at ? timeLeft(invite.expires_at) : t('Never expires')} · ${uses}`
}

const EXPIRIES: { minutes: number | null; label: string }[] = [
  { minutes: 30, label: t('30 minutes') },
  { minutes: 24 * 60, label: t('1 day') },
  { minutes: 7 * 24 * 60, label: t('7 days') },
  { minutes: null, label: t('Never') },
]
const LIMITS = [1, 5, 10, 25, 50, 100]

/** Links that expire or admit only so many people: make one, see how it is doing, take it back. */
function LimitedInvites({ serverId, takeFocus, invites, onChange }: {
  serverId: string
  takeFocus: boolean
  invites: ServerInvite[]
  onChange: (invites: ServerInvite[]) => void
}) {
  const firstChoice = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (!takeFocus) return
    firstChoice.current?.focus({ preventScroll: true })
    firstChoice.current?.closest('.server-limited-invites')?.scrollIntoView({ block: 'nearest' })
  }, [takeFocus])
  const token = useAuthStore((state) => state.token)
  const [minutes, setMinutes] = useState('10080')
  const [limit, setLimit] = useState('10')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const run = async (action: () => Promise<ServerInvite[]>) => {
    setBusy(true)
    setError(null)
    try {
      onChange(await action())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Please try again.'))
    } finally {
      setBusy(false)
    }
  }
  const create = () => run(async () => [
    await serverApi.createInvite(serverId, { expires_in_minutes: minutes ? Number(minutes) : null, max_uses: limit ? Number(limit) : null }, token),
    ...invites,
  ])
  const remove = (code: string) => run(async () => {
    await serverApi.deleteInvite(serverId, code, token)
    return invites.filter((invite) => invite.code !== code)
  })
  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(inviteUrl(code))
      setCopied(code)
      setTimeout(() => setCopied((current) => current === code ? null : current), 2000)
    } catch {
      setError(t('Could not copy the invite link to your clipboard.'))
    }
  }

  return (
    <div className="server-limited-invites">
      <h5>{t('Links with a limit')}</h5>
      <div className="server-limited-invites__form">
        <label>
          <span>{t('Expires after')}</span>
          <span className="settings-filter">
            <select ref={firstChoice} className="settings-input" value={minutes} onChange={(event) => setMinutes(event.target.value)}>
              {EXPIRIES.map((expiry) => <option key={expiry.label} value={expiry.minutes ?? ''}>{expiry.label}</option>)}
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </span>
        </label>
        <label>
          <span>{t('Who can use it')}</span>
          <span className="settings-filter">
            <select className="settings-input" value={limit} onChange={(event) => setLimit(event.target.value)}>
              {LIMITS.map((count) => <option key={count} value={count}>{count === 1 ? t('{{count}} person', { count }) : t('{{count}} people', { count })}</option>)}
              <option value="">{t('Anyone')}</option>
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </span>
        </label>
        <SettingsButton tone="primary" disabled={busy} onClick={() => void create()}>
          <Plus size={15} aria-hidden="true" />
          {t('Create link')}
        </SettingsButton>
      </div>
      <SettingsError>{error}</SettingsError>
      {invites.length > 0 && (
        <ul>
          {invites.map((invite) => (
            <li key={invite.code}>
              <code title={inviteUrl(invite.code)}>{withoutScheme(inviteUrl(invite.code))}</code>
              <span>{inviteState(invite)}</span>
              <SettingsButton tone="outline" aria-label={t('Copy link {{code}}', { code: invite.code })} onClick={() => void copy(invite.code)}>
                {copied === invite.code ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                {copied === invite.code ? t('Copied') : t('Copy')}
              </SettingsButton>
              <SettingsButton tone="outline" disabled={busy} aria-label={t('Remove link {{code}}', { code: invite.code })} onClick={() => void remove(invite.code)}>
                <Trash2 size={15} aria-hidden="true" />
                {t('Remove')}
              </SettingsButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
