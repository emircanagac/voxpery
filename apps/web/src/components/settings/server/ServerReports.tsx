import { useCallback, useEffect, useState } from 'react'
import { ArrowUpRight, Check, Clock, MessageSquareText, Trash2 } from 'lucide-react'
import {
  messageApi, serverApi, type RaidEventEntry, type ServerReportEntry, type ServerTimeoutEntry, type ServerVoiceRestrictionEntry,
} from '../../../api'
import { formatDateTime, formatTime } from '../../../dateFormat'
import { t } from '../../../i18n'
import { tRich } from '../../../i18nRich'
import { raidEventLabel, raidEventSummary } from '../../../moderationEventText'
import { REPORT_REASONS } from '../../../pages/appLayoutModel'
import { messagePreviewText } from '../../../replyPreview'
import { useAuthStore } from '../../../stores/auth'
import { useToastStore } from '../../../stores/toast'
import AutoGrowTextarea from '../../AutoGrowTextarea'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsBox, SettingsButton, SettingsError, SettingsFold, SettingsPhoto } from '../SettingsParts'
import type { ServerReports as Reports } from './useServerReports'

type Question = { kind: 'delete' | 'timeout'; report: ServerReportEntry }

const messageOf = (cause: unknown, fallback: string) => cause instanceof Error ? cause.message : fallback
/** Today's things by time, older ones with their date. */
const when = (value: string) => new Date(value).toDateString() === new Date().toDateString() ? formatTime(value) : formatDateTime(value)

export default function ServerReports({ serverId, reports, canListReports, canModerateMessages, onOpenMessage }: {
  serverId: string
  reports: Reports
  canListReports: boolean
  canModerateMessages: boolean
  onOpenMessage: (report: ServerReportEntry) => void
}) {
  const token = useAuthStore((state) => state.token)
  const ownId = useAuthStore((state) => state.user?.id)
  const [question, setQuestion] = useState<Question | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [timeouts, setTimeouts] = useState<ServerTimeoutEntry[] | null>(null)
  const [restrictions, setRestrictions] = useState<ServerVoiceRestrictionEntry[] | null>(null)
  const [raids, setRaids] = useState<RaidEventEntry[] | null>(null)

  const loadTimeouts = useCallback(async () => setTimeouts(await serverApi.listTimeouts(serverId, token)), [serverId, token])
  const loadRestrictions = useCallback(async () => setRestrictions(await serverApi.listVoiceRestrictions(serverId, token)), [serverId, token])
  useEffect(() => {
    Promise.all([loadTimeouts(), serverApi.listRaidEvents(serverId, token).then(setRaids)])
      .catch((cause) => setError(messageOf(cause, t('Failed to load moderation activity.'))))
    // Only people who may mute or deafen others see this part.
    loadRestrictions().catch(() => setRestrictions(null))
  }, [loadRestrictions, loadTimeouts, serverId, token])

  const run = async (id: string, action: () => Promise<unknown>, fallback: string) => {
    setBusy(id)
    setError(null)
    try {
      await action()
    } catch (cause) {
      setError(messageOf(cause, fallback))
    } finally {
      setBusy(null)
    }
  }
  const deleteMessage = (report: ServerReportEntry) => run(report.id, async () => {
    await messageApi.delete(report.message_id!, token)
    useToastStore.getState().pushToast({ level: 'info', title: t('Message deleted'), message: t('The reported message from {{reported_username}} is deleted.', { reported_username: report.reported_username }) })
    await reports.refresh()
  }, t('Failed to delete the message.'))
  const timeOut = (report: ServerReportEntry, minutes: number, reason: string) => run(report.id, async () => {
    await serverApi.timeoutMember(serverId, report.reported_user_id, token, { duration_minutes: minutes, reason: reason.trim() || null })
    useToastStore.getState().pushToast({ level: 'info', title: t('Member timed out'), message: t('{{reported_username}} cannot send messages or join voice until the timeout ends.', { reported_username: report.reported_username }) })
    await loadTimeouts()
  }, t('Failed to timeout the member.'))

  const open = reports.entries?.filter((entry) => entry.status === 'open')
  const resolved = reports.entries?.filter((entry) => entry.status !== 'open')
  const card = (report: ServerReportEntry) => (
    <ReportCard key={report.id} report={report}>
      {report.status === 'open' && (
        <div className="report-card__buttons">
          {report.message_id && report.channel_id && (
            <SettingsButton onClick={() => onOpenMessage(report)}>
              <ArrowUpRight size={15} aria-hidden="true" />
              {t('Open message')}
            </SettingsButton>
          )}
          {report.message_id && canModerateMessages && (
            <SettingsButton tone="danger" disabled={busy === report.id} onClick={() => setQuestion({ kind: 'delete', report })}>
              <Trash2 size={15} aria-hidden="true" />
              {t('Delete message')}
            </SettingsButton>
          )}
          {canModerateMessages && report.reported_user_id !== ownId && (
            <SettingsButton tone="danger" disabled={busy === report.id} onClick={() => setQuestion({ kind: 'timeout', report })}>
              <Clock size={15} aria-hidden="true" />
              {t('Time out')}
            </SettingsButton>
          )}
          <SettingsButton
            tone="primary"
            className="report-card__resolve"
            disabled={busy === report.id}
            onClick={() => void run(report.id, async () => {
              await serverApi.resolveReport(serverId, report.id, token)
              await reports.refresh()
            }, t('Failed to resolve report.'))}
          >
            <Check size={15} aria-hidden="true" />
            {t('Mark as resolved')}
          </SettingsButton>
        </div>
      )}
    </ReportCard>
  )

  return (
    <>
      <SettingsError>{error ? t(error) : reports.error && t(reports.error)}</SettingsError>
      {canListReports && !reports.entries && !reports.error && <p className="settings-empty">{t('Loading reports...')}</p>}
      {open?.length === 0 && <p className="settings-empty">{t('No open reports.')}</p>}
      {open?.map(card)}
      {resolved && resolved.length > 0 && <SettingsFold title={t('Resolved reports')} count={resolved.length}>{resolved.map(card)}</SettingsFold>}
      {timeouts && (
        <SettingsFold title={t('Active timeouts')} count={timeouts.length} defaultOpen={timeouts.length > 0}>
          {timeouts.length === 0 && <p className="settings-hint">{t('No active timeouts.')}</p>}
          {timeouts.length > 0 && (
            <SettingsBox>
              {timeouts.map((entry) => (
                <div key={entry.user_id} className="moderation-row">
                  <SettingsPhoto name={entry.username} url={entry.avatar_url} />
                  <div className="settings-row__copy">
                    <strong>{entry.username}</strong>
                    <small>
                      {entry.timeout_by_username
                        ? t('Until {{time}} by {{name}}', { time: formatDateTime(entry.timed_out_until), name: entry.timeout_by_username })
                        : t('Until {{time}}', { time: formatDateTime(entry.timed_out_until) })}
                    </small>
                    {entry.reason && <small>{t('Reason:')} {entry.reason}</small>}
                  </div>
                  <SettingsButton
                    disabled={busy === entry.user_id}
                    aria-label={t('Clear timeout for {{username}}', { username: entry.username })}
                    onClick={() => void run(entry.user_id, async () => {
                      await serverApi.clearMemberTimeout(serverId, entry.user_id, token)
                      await loadTimeouts()
                    }, t('Failed to clear timeout.'))}
                  >
                    {t('Clear timeout')}
                  </SettingsButton>
                </div>
              ))}
            </SettingsBox>
          )}
        </SettingsFold>
      )}
      {restrictions && (
        <SettingsFold title={t('Voice restrictions')} count={restrictions.length} defaultOpen={restrictions.length > 0}>
          <p className="settings-hint">
            {restrictions.length === 0 ? t('No server-muted or deafened members.') : t('These stay after a member leaves the voice channel.')}
          </p>
          {restrictions.length > 0 && <SettingsBox>
            {restrictions.map((entry) => (
              <div key={entry.user_id} className="moderation-row">
                <SettingsPhoto name={entry.username} />
                <div className="settings-row__copy">
                  <strong>{entry.username}</strong>
                  <small>
                    {entry.voice_server_muted && entry.voice_server_deafened ? t('Server muted and deafened')
                      : entry.voice_server_muted ? t('Server muted') : t('Server deafened')}
                  </small>
                </div>
                <SettingsButton
                  disabled={busy === entry.user_id}
                  aria-label={t('Remove voice restriction for {{username}}', { username: entry.username })}
                  onClick={() => void run(entry.user_id, async () => {
                    await serverApi.clearMemberVoiceModeration(serverId, entry.user_id, { muted: entry.voice_server_muted, deafened: entry.voice_server_deafened }, token)
                    await loadRestrictions()
                  }, t('Could not remove the voice restriction.'))}
                >
                  {t('Remove')}
                </SettingsButton>
              </div>
            ))}
          </SettingsBox>}
        </SettingsFold>
      )}
      {raids && (
        <SettingsFold title={t('Raid events')} count={raids.length} defaultOpen={raids.length > 0}>
          {raids.length === 0 && <p className="settings-hint">{t('No raid events yet.')}</p>}
          {raids.length > 0 && <SettingsBox>{raids.map((entry) => <RaidRow key={entry.id} entry={entry} />)}</SettingsBox>}
        </SettingsFold>
      )}
      {question?.kind === 'delete' && (
        <ConfirmDialog
          title={t('Delete reported message')}
          confirmLabel={t('Delete message')}
          onCancel={() => setQuestion(null)}
          onConfirm={() => { setQuestion(null); void deleteMessage(question.report) }}
        >
          {question.report.channel_name
            ? tRich('Delete the message from {{name}} in #{{channel}}? This cannot be undone.', { name: <strong>{question.report.reported_username}</strong>, channel: question.report.channel_name })
            : tRich('Delete the message from {{name}}? This cannot be undone.', { name: <strong>{question.report.reported_username}</strong> })}
        </ConfirmDialog>
      )}
      {question?.kind === 'timeout' && (
        <TimeoutDialog
          name={question.report.reported_username}
          onCancel={() => setQuestion(null)}
          onConfirm={(minutes, reason) => { setQuestion(null); void timeOut(question.report, minutes, reason) }}
        />
      )}
    </>
  )
}

function ReportCard({ report, children }: { report: ServerReportEntry; children: React.ReactNode }) {
  const values = { channel: `#${report.channel_name}`, name: report.reporter_username, time: when(report.created_at) }
  const quote = report.message_excerpt && messagePreviewText(report.message_excerpt, 1000)
  return (
    <article className="settings-box report-card">
      <div className="report-card__head">
        <SettingsPhoto name={report.reported_username} url={report.reported_avatar_url} />
        <div className="settings-row__copy">
          <strong>{report.reported_username}</strong>
          <small>
            {!report.message_id ? t('Member · reported by {{name}} · {{time}}', values)
              : report.channel_name ? t('Message in {{channel}} · reported by {{name}} · {{time}}', values)
                : t('Message · reported by {{name}} · {{time}}', values)}
          </small>
        </div>
        <span className="settings-pill">{REPORT_REASONS.find((reason) => reason.value === report.reason)?.label ?? report.reason}</span>
      </div>
      {quote && <blockquote className="report-card__quote">{quote}</blockquote>}
      {report.details && (
        <p className="report-card__note">
          <MessageSquareText size={14} aria-hidden="true" />
          {t('{{name}}: “{{note}}”', { name: report.reporter_username, note: report.details })}
        </p>
      )}
      {report.resolved_at && report.resolved_by_username && (
        <p className="report-card__note">{t('Resolved by {{name}} on {{date}}', { name: report.resolved_by_username, date: formatDateTime(report.resolved_at) })}</p>
      )}
      {children}
    </article>
  )
}

function RaidRow({ entry }: { entry: RaidEventEntry }) {
  const summary = raidEventSummary(entry.event_type, entry.metadata)
  return (
    <div className="moderation-row raid-row">
      <div className="settings-row__copy">
        <strong>{raidEventLabel(entry.event_type)}</strong>
        <small>
          {formatDateTime(entry.created_at)}
          {entry.username ? t(' by {{username}}', { username: entry.username }) : ''}
          {entry.channel_name ? t(' in #{{channel_name}}', { channel_name: entry.channel_name }) : ''}
        </small>
        {summary && <p>{summary}</p>}
        {entry.metadata != null && (
          <details className="raid-row__details">
            <summary>{t('Event details')}</summary>
            <pre>{JSON.stringify(entry.metadata, null, 2)}</pre>
          </details>
        )}
      </div>
    </div>
  )
}

function TimeoutDialog({ name, onCancel, onConfirm }: { name: string; onCancel: () => void; onConfirm: (minutes: number, reason: string) => void }) {
  const [minutes, setMinutes] = useState(60)
  const [reason, setReason] = useState('')
  return (
    <ConfirmDialog title={t('Timeout member')} confirmLabel={t('Time out')} onCancel={onCancel} onConfirm={() => onConfirm(minutes, reason)}>
      <p>{tRich('Timeout {{name}} from sending messages and talking in voice.', { name: <strong>{name}</strong> })}</p>
      <div className="form-group">
        <label htmlFor="report-timeout-duration">{t('Duration')}</label>
        <select id="report-timeout-duration" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
          <option value={5}>{t('5 minutes')}</option>
          <option value={60}>{t('1 hour')}</option>
          <option value={1440}>{t('24 hours')}</option>
          <option value={10080}>{t('7 days')}</option>
        </select>
      </div>
      <div className="form-group">
        <label htmlFor="report-timeout-reason">{t('Reason')}</label>
        <AutoGrowTextarea id="report-timeout-reason" value={reason} maxLength={500} rows={3} placeholder={t('Optional moderation note')} onChange={(event) => setReason(event.target.value)} />
      </div>
    </ConfirmDialog>
  )
}
