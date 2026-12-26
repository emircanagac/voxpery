import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { serverApi, type AuditLogEntry, type MemberInfo } from '../../../api'
import { formatDay, formatTime } from '../../../dateFormat'
import { t } from '../../../i18n'
import { useAuthStore } from '../../../stores/auth'
import { SettingsActions, SettingsBox, SettingsButton, SettingsError, SettingsPhoto } from '../SettingsParts'
import { AUDIT_ACTIONS, auditLook, auditText, groupAuditEntries } from './auditLog'

const PAGE = 50

export default function ServerAuditLogSection({ serverId, members }: { serverId: string; members: MemberInfo[] }) {
  const token = useAuthStore((state) => state.token)
  const [action, setAction] = useState('')
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null)
  const [older, setOlder] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef(0)

  const load = useCallback(async (before: string | null) => {
    const id = ++request.current
    setError(null)
    setLoadingOlder(!!before)
    if (!before) setEntries(null)
    try {
      const page = await serverApi.auditLog(serverId, token, { action: action || undefined, before: before ?? undefined, limit: PAGE })
      if (request.current !== id) return
      setEntries((current) => before ? [...(current ?? []), ...page.entries] : page.entries)
      setOlder(page.next_before)
    } catch (cause) {
      if (request.current === id) setError(cause instanceof Error ? cause.message : t('Failed to load audit log.'))
    } finally {
      if (request.current === id) setLoadingOlder(false)
    }
  }, [action, serverId, token])
  useEffect(() => {
    void load(null)
    const current = request
    return () => { current.current += 1 }
  }, [load])

  return (
    <>
      <SettingsActions>
        <span className="settings-filter">
          <select className="settings-input" aria-label={t('Filter audit log by action')} value={action} onChange={(event) => setAction(event.target.value)}>
            <option value="">{t('All actions')}</option>
            {AUDIT_ACTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </SettingsActions>
      <SettingsError>{error && t(error)}</SettingsError>
      {!entries && !error && <p className="settings-empty">{t('Loading audit log…')}</p>}
      {entries?.length === 0 && <p className="settings-empty">{t('No audit entries match this filter.')}</p>}
      {entries && groupAuditEntries(entries).map(({ day, groups }) => (
        <section key={day} className="audit-day">
          <h3>{formatDay(day)}</h3>
          <SettingsBox>
            {groups.map((group) => <AuditGroup key={group[0].id} entries={group} members={members} />)}
          </SettingsBox>
        </section>
      ))}
      {older && (
        <SettingsButton tone="outline" className="audit-older" disabled={loadingOlder} onClick={() => void load(older)}>
          {loadingOlder ? t('Loading…') : t('Load older entries')}
        </SettingsButton>
      )}
    </>
  )
}

function AuditGroup({ entries, members }: { entries: AuditLogEntry[]; members: MemberInfo[] }) {
  const [open, setOpen] = useState(false)
  const more = entries.length - 1
  return (
    <>
      <AuditRow entry={entries[0]} members={members}>
        {more > 0 && (
          <button type="button" className="audit-more" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? t('Show less') : t('+{{count}} more', { count: more })}
          </button>
        )}
      </AuditRow>
      {open && entries.slice(1).map((entry) => <AuditRow key={entry.id} entry={entry} members={members} />)}
    </>
  )
}

function AuditRow({ entry, members, children }: { entry: AuditLogEntry; members: MemberInfo[]; children?: React.ReactNode }) {
  const nameOf = (id: string | null) => members.find((member) => member.user_id === id)?.username ?? null
  const actor = entry.actor_username ?? nameOf(entry.actor_id) ?? t('Unknown User')
  const { icon: Icon, tone } = auditLook(entry.action)
  const { sentence, note } = auditText(entry, actor, entry.resource_username ?? nameOf(entry.resource_id))
  // Bans, kicks and timeouts keep their reason in the details.
  const details = entry.details as Record<string, unknown> | null
  const reason = entry.reason ?? (typeof details?.reason === 'string' ? details.reason.trim() : '')
  return (
    <div className="audit-row">
      <span className={`audit-row__icon is-${tone}`} aria-hidden="true"><Icon size={15} /></span>
      <SettingsPhoto name={actor} url={entry.actor_avatar_url} size={24} />
      <div className="audit-row__text">
        <p>{sentence} {children}</p>
        {note && <small>{note}</small>}
        {reason && <small>{t('Reason:')} {reason}</small>}
      </div>
      <time dateTime={entry.at}>{formatTime(entry.at)}</time>
    </div>
  )
}
