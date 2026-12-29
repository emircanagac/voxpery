import { useEffect, useState } from 'react'
import { Bot, Check, Copy, KeyRound, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { serverApi, type ServerBot } from '../../../api'
import { formatDate } from '../../../dateFormat'
import { t } from '../../../i18n'
import { tRich } from '../../../i18nRich'
import { useAuthStore } from '../../../stores/auth'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsBox, SettingsButton, SettingsError, SettingsRow } from '../SettingsParts'

const NAME_MIN = 3
const NAME_MAX = 32

/** The accounts of software that reads and writes in this server; only the owner manages them. */
export default function ServerBotsSection({ serverId }: { serverId: string }) {
  const token = useAuthStore((state) => state.token)
  // null while loading.
  const [bots, setBots] = useState<ServerBot[] | null>(null)
  const [username, setUsername] = useState('')
  const [asking, setAsking] = useState<{ action: 'reset' | 'delete'; bot: ServerBot } | null>(null)
  /** Shown once: the server keeps only a digest of the token. */
  const [issued, setIssued] = useState<{ userId: string; username: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = username.trim()

  useEffect(() => {
    let current = true
    void serverApi.listBots(serverId, token)
      .then((list) => { if (current) setBots(list) })
      .catch((cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : t('Please try again.')) })
    return () => { current = false }
  }, [serverId, token])

  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Please try again.'))
    } finally {
      setBusy(false)
    }
  }
  const show = (bot: ServerBot, botToken: string) => {
    setCopied(false)
    setIssued({ userId: bot.user_id, username: bot.username, token: botToken })
  }
  const create = () => run(async () => {
    const { token: botToken, ...bot } = await serverApi.createBot(serverId, name, token)
    setBots((list) => [...(list ?? []), bot])
    setUsername('')
    show(bot, botToken)
  })
  const confirm = ({ action, bot }: NonNullable<typeof asking>) => {
    setAsking(null)
    return run(async () => {
      if (action === 'delete') {
        await serverApi.deleteBot(serverId, bot.user_id, token)
        setBots((list) => list?.filter((item) => item.user_id !== bot.user_id) ?? null)
        setIssued((shown) => shown?.userId === bot.user_id ? null : shown)
        return
      }
      const { token: botToken, ...updated } = await serverApi.resetBotToken(serverId, bot.user_id, token)
      setBots((list) => list?.map((item) => item.user_id === updated.user_id ? updated : item) ?? null)
      show(updated, botToken)
    })
  }
  const copy = async () => {
    if (!issued) return
    try {
      await navigator.clipboard.writeText(issued.token)
      setCopied(true)
    } catch {
      setError(t('Could not copy. Select the token and copy it yourself.'))
    }
  }

  return (
    <>
      <SettingsError>{error}</SettingsError>
      {issued && (
        <SettingsBox title={t('Token of {{username}}', { username: issued.username })} className="server-bot-token">
          <p>{t('Copy it now. It is shown only once, and anyone who has it can act as this bot.')}</p>
          <div className="server-invite-link">
            <KeyRound size={16} aria-hidden="true" />
            <code>{issued.token}</code>
            <SettingsButton tone="primary" onClick={() => void copy()}>
              {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
              {copied ? t('Copied') : t('Copy token')}
            </SettingsButton>
          </div>
          <SettingsButton tone="outline" onClick={() => setIssued(null)}>{t('Done')}</SettingsButton>
        </SettingsBox>
      )}
      <SettingsBox title={t('Create a bot')} className="server-bot-create">
        <form onSubmit={(event) => { event.preventDefault(); if (name.length >= NAME_MIN) void create() }}>
          <input className="settings-input" autoComplete="off" maxLength={NAME_MAX} aria-label={t('Bot username')} placeholder={t('Bot username')} value={username} onChange={(event) => setUsername(event.target.value)} />
          <SettingsButton type="submit" tone="primary" disabled={busy || name.length < NAME_MIN}>
            <Plus size={15} aria-hidden="true" />
            {t('Create bot')}
          </SettingsButton>
        </form>
        <p>{t('A new bot can do what everyone in this server can. Give it roles to allow more.')}</p>
      </SettingsBox>
      {bots && (
        <SettingsBox title={t('Bots')}>
          {bots.length === 0 && <p className="settings-row__desc">{t('No bots yet.')}</p>}
          {bots.map((bot) => (
            <SettingsRow
              key={bot.user_id}
              wrapControl
              icon={<Bot size={18} />}
              title={bot.username}
              description={bot.is_member
                ? t('Token created on {{date}}', { date: formatDate(bot.token_created_at) })
                : t('Removed from the server. Its token no longer works.')}
            >
              {bot.is_member && (
                <SettingsButton tone="outline" disabled={busy} aria-label={t('Reset the token of {{username}}', { username: bot.username })} onClick={() => setAsking({ action: 'reset', bot })}>
                  <RotateCcw size={14} aria-hidden="true" />
                  {t('Reset token')}
                </SettingsButton>
              )}
              <SettingsButton tone="danger" disabled={busy} aria-label={t('Delete {{username}}', { username: bot.username })} onClick={() => setAsking({ action: 'delete', bot })}>
                <Trash2 size={14} aria-hidden="true" />
                {t('Delete')}
              </SettingsButton>
            </SettingsRow>
          ))}
        </SettingsBox>
      )}
      {asking && (
        <ConfirmDialog
          title={asking.action === 'delete' ? t('Delete bot') : t('Reset bot token')}
          confirmLabel={asking.action === 'delete' ? t('Delete bot') : t('Reset token')}
          onCancel={() => setAsking(null)}
          onConfirm={() => void confirm(asking)}
        >
          {asking.action === 'delete'
            ? tRich('{{username}} and every message it sent will be deleted. This cannot be undone.', { username: <strong>{asking.bot.username}</strong> })
            : tRich('The current token of {{username}} stops working, so the bot stays offline until you give it the new one.', { username: <strong>{asking.bot.username}</strong> })}
        </ConfirmDialog>
      )}
    </>
  )
}
