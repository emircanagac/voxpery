import { useCallback, useEffect, useState, type KeyboardEvent } from 'react'
import { Ban, Flag, ShieldAlert } from 'lucide-react'
import { serverApi, type ServerBanEntry, type ServerReportEntry } from '../../../api'
import { formatDateTime } from '../../../dateFormat'
import { t } from '../../../i18n'
import { useAuthStore } from '../../../stores/auth'
import { SettingsBox, SettingsButton, SettingsError, SettingsPhoto } from '../SettingsParts'
import { useUnsavedChanges } from '../settingsContext'
import ServerAutoMod from './ServerAutoMod'
import ServerReports from './ServerReports'
import type { ServerReports as Reports } from './useServerReports'

export type SafetyTab = 'reports' | 'automod' | 'bans'

type Props = {
  serverId: string
  initialTab: SafetyTab | null
  reports: Reports
  canListReports: boolean
  canModerateMessages: boolean
  canBan: boolean
  canTimeOut: (memberId: string) => boolean
  onOpenMessage: (report: ServerReportEntry) => void
}

export default function ServerSafetySection({ serverId, initialTab, reports, canListReports, canModerateMessages, canBan, canTimeOut, onOpenMessage }: Props) {
  const [editing, setEditing] = useState(false)
  const leave = useUnsavedChanges(editing)
  const bans = useBans(serverId, canBan)
  const openReports = reports.entries?.filter((entry) => entry.status === 'open').length ?? 0
  const tabs = [
    { id: 'reports' as const, label: t('Reports'), icon: Flag, count: openReports, visible: true },
    { id: 'automod' as const, label: t('AutoMod'), icon: ShieldAlert, count: 0, visible: canModerateMessages },
    { id: 'bans' as const, label: t('Bans'), icon: Ban, count: bans.entries?.length ?? 0, visible: canBan },
  ].filter((tab) => tab.visible)
  const [wanted, setWanted] = useState<SafetyTab>(initialTab ?? 'reports')
  const active = tabs.some((tab) => tab.id === wanted) ? wanted : 'reports'

  const select = (id: SafetyTab) => {
    if (id !== active) leave(() => setWanted(id))
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const current = tabs.findIndex((tab) => tab.id === active)
    const next = {
      ArrowRight: (current + 1) % tabs.length,
      ArrowLeft: (current + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    select(tabs[next].id)
    document.getElementById(`safety-tab-${tabs[next].id}`)?.focus()
  }

  return (
    <>
      <div className="settings-tabs" role="tablist" aria-label={t('Safety sections')} onKeyDown={onKeyDown}>
        {tabs.map(({ id, label, icon: Icon, count }) => (
          <button
            key={id}
            id={`safety-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={active === id}
            aria-controls="safety-panel"
            tabIndex={active === id ? 0 : -1}
            onClick={() => select(id)}
          >
            <Icon size={15} aria-hidden="true" />
            {label}
            {count > 0 && <> <span className="settings-number">{count}</span></>}
          </button>
        ))}
      </div>
      <div id="safety-panel" className="settings-column" role="tabpanel" aria-labelledby={`safety-tab-${active}`}>
        {active === 'reports' && (
          <ServerReports serverId={serverId} reports={reports} canListReports={canListReports} canModerateMessages={canModerateMessages} canTimeOut={canTimeOut} onOpenMessage={onOpenMessage} />
        )}
        {active === 'automod' && <ServerAutoMod serverId={serverId} onEditingChange={setEditing} />}
        {active === 'bans' && <Bans {...bans} />}
      </div>
    </>
  )
}

function useBans(serverId: string, enabled: boolean) {
  const token = useAuthStore((state) => state.token)
  const [entries, setEntries] = useState<ServerBanEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => setEntries(await serverApi.listBans(serverId, token)), [serverId, token])
  useEffect(() => {
    if (enabled) load().catch((cause) => setError(cause instanceof Error ? cause.message : t('Failed to load banned members.')))
  }, [enabled, load])
  const unban = async (userId: string) => {
    setError(null)
    try {
      await serverApi.unbanMember(serverId, userId, token)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to unban member.'))
    }
  }
  return { entries, error, unban }
}

function Bans({ entries, error, unban }: ReturnType<typeof useBans>) {
  const [busy, setBusy] = useState<string | null>(null)
  return (
    <>
      <SettingsError>{error && t(error)}</SettingsError>
      {!entries && !error && <p className="settings-empty">{t('Loading banned users...')}</p>}
      {entries?.length === 0 && <p className="settings-empty">{t('No banned users.')}</p>}
      {entries && entries.length > 0 && (
        <SettingsBox>
          {entries.map((entry) => (
            <div key={entry.user_id} className="moderation-row">
              <SettingsPhoto name={entry.username} url={entry.avatar_url} />
              <div className="settings-row__copy">
                <strong>{entry.username}</strong>
                <small>{t('Banned by {{name}} on {{date}}', { name: entry.banned_by_username, date: formatDateTime(entry.created_at) })}</small>
                {entry.reason && <small>{t('Reason:')} {entry.reason}</small>}
              </div>
              <SettingsButton
                disabled={busy === entry.user_id}
                aria-label={t('Unban {{username}}', { username: entry.username })}
                onClick={() => {
                  setBusy(entry.user_id)
                  void unban(entry.user_id).finally(() => setBusy(null))
                }}
              >
                {busy === entry.user_id ? t('Unbanning...') : t('Unban')}
              </SettingsButton>
            </div>
          ))}
        </SettingsBox>
      )}
    </>
  )
}
