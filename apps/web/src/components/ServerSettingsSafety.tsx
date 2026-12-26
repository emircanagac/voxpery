import { t } from '../i18n'
import AutoGrowTextarea from './AutoGrowTextarea'
import { tRich } from '../i18nRich'
import { useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Ban, Flag, ShieldAlert } from 'lucide-react'
import ModalSurface from './ModalSurface'
import ServerSettingsAutoMod from './ServerSettingsAutoMod'
import ServerSettingsVoiceRestrictions from './ServerSettingsVoiceRestrictions'
import type { AuthToken, RaidEventEntry, ServerBanEntry, ServerReportEntry, ServerTimeoutEntry } from '../api'
import { raidEventLabel, raidEventSummary } from '../moderationEventText'
import { formatDateTime } from '../dateFormat'
import { messagePreviewText } from '../replyPreview'
import { useAuthStore } from '../stores/auth'

export type SafetySettingsTab = 'reports' | 'automod' | 'bans'

type ReportReason = 'spam' | 'harassment' | 'inappropriate_content' | 'impersonation' | 'other'

const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
    { value: 'spam', label: t('Spam') },
    { value: 'harassment', label: t('Harassment') },
    { value: 'inappropriate_content', label: t('Inappropriate content') },
    { value: 'impersonation', label: t('Impersonation') },
    { value: 'other', label: t('Other') },
]

type ServerSettingsSafetyProps = {
    activeTab: SafetySettingsTab
    onTabChange: (tab: SafetySettingsTab) => void
    serverId: string | null
    token: AuthToken
    canViewReports: boolean
    canManageAutoMod: boolean
    canManageBans: boolean
    reportEntries: ServerReportEntry[] | null
    reportEntriesLoading: boolean
    reportEntriesError: string | null
    resolveReportInFlightId: string | null
    timeoutEntries: ServerTimeoutEntry[] | null
    raidEventEntries: RaidEventEntry[] | null
    clearTimeoutInFlightUserId: string | null
    banEntries: ServerBanEntry[] | null
    banEntriesLoading: boolean
    banEntriesError: string | null
    unbanInFlightUserId: string | null
    onResolveReport: (reportId: string) => void
    onClearTimeout: (userId: string) => void
    onUnban: (userId: string) => void
    /** Quick actions on a report card; each is shown only when the caller may use it. */
    onOpenReportedMessage?: (entry: ServerReportEntry) => void
    onDeleteReportedMessage?: (entry: ServerReportEntry) => Promise<void>
    onTimeoutReportedMember?: (entry: ServerReportEntry, durationMinutes: number, reason: string) => Promise<void>
}

type ReportAction =
    | { kind: 'delete'; entry: ServerReportEntry }
    | { kind: 'timeout'; entry: ServerReportEntry; durationMinutes: number; reason: string }

export default function ServerSettingsSafety({
    activeTab,
    onTabChange,
    serverId,
    token,
    canViewReports,
    canManageAutoMod,
    canManageBans,
    reportEntries,
    reportEntriesLoading,
    reportEntriesError,
    resolveReportInFlightId,
    timeoutEntries,
    raidEventEntries,
    clearTimeoutInFlightUserId,
    banEntries,
    banEntriesLoading,
    banEntriesError,
    unbanInFlightUserId,
    onResolveReport,
    onClearTimeout,
    onUnban,
    onOpenReportedMessage,
    onDeleteReportedMessage,
    onTimeoutReportedMember,
}: ServerSettingsSafetyProps) {
    const currentUserId = useAuthStore((state) => state.user?.id)
    const [reportAction, setReportAction] = useState<ReportAction | null>(null)
    const [reportActionBusy, setReportActionBusy] = useState(false)
    const runReportAction = async () => {
        if (!reportAction) return
        setReportActionBusy(true)
        try {
            if (reportAction.kind === 'delete') await onDeleteReportedMessage?.(reportAction.entry)
            else await onTimeoutReportedMember?.(reportAction.entry, reportAction.durationMinutes, reportAction.reason)
            setReportAction(null)
        } finally {
            setReportActionBusy(false)
        }
    }
    const tabs = [
        { id: 'reports' as const, label: t('Reports'), icon: Flag, visible: canViewReports },
        { id: 'automod' as const, label: t('AutoMod'), icon: ShieldAlert, visible: canManageAutoMod },
        { id: 'bans' as const, label: t('Bans'), icon: Ban, visible: canManageBans },
    ].filter((tab) => tab.visible)
    const panelProps = { id: 'server-safety-panel', role: 'tabpanel', 'aria-labelledby': `server-safety-tab-${activeTab}` }

    const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        const current = tabs.findIndex((tab) => tab.id === activeTab)
        const next = event.key === 'ArrowRight' ? tabs[(current + 1) % tabs.length]
            : event.key === 'ArrowLeft' ? tabs.at(current - 1)
                : event.key === 'Home' ? tabs[0]
                    : event.key === 'End' ? tabs.at(-1) : undefined
        if (!next || event.altKey || event.ctrlKey || event.metaKey) return
        event.preventDefault()
        onTabChange(next.id)
        document.getElementById(`server-safety-tab-${next.id}`)?.focus()
    }

    return (
        <>
            <div className="server-settings-subnav" role="tablist" aria-label={t('Safety sections')} onKeyDown={handleTabKeyDown}>
                {tabs.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        id={`server-safety-tab-${id}`}
                        type="button"
                        role="tab"
                        aria-selected={activeTab === id}
                        aria-controls="server-safety-panel"
                        tabIndex={activeTab === id ? 0 : -1}
                        className={`server-settings-subnav__item ${activeTab === id ? 'server-settings-subnav__item--active' : ''}`}
                        onClick={() => onTabChange(id)}
                    >
                        <Icon size={15} />
                        <span>{label}</span>
                    </button>
                ))}
            </div>

            {activeTab === 'reports' && canViewReports && (
                <section {...panelProps} className="server-settings-card server-settings-card--audit server-settings-card--stack server-settings-safety-section">
                    <h3 className="server-settings-card__title">{t('Reports')}</h3>
                    <div className="server-settings-panel-copy">
                        <p className="server-settings-note">
                            {t('Review user and message reports submitted by the community, then resolve them once handled.')}
                        </p>
                    </div>
                    {reportEntriesError && (
                        <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>
                            {reportEntriesError && t(reportEntriesError)}
                        </div>
                    )}
                    {reportEntriesLoading && (
                        <div className="server-settings-empty-state">
                            {t('Loading reports...')}
                        </div>
                    )}
                    {!reportEntriesLoading && reportEntries && reportEntries.length === 0 && (
                        <div className="server-settings-empty-state">
                            {t('No reports yet.')}
                        </div>
                    )}
                    {!reportEntriesLoading && reportEntries && reportEntries.length > 0 && (
                        <div className="server-report-list">
                            {reportEntries.map((entry) => (
                                <div key={entry.id} className="server-report-row">
                                    <div className="server-report-meta">
                                        <div className="server-report-head">
                                            <strong>
                                                {entry.message_id ? t('Message report: {{reported_username}}', { reported_username: entry.reported_username }) : t('User report: {{reported_username}}', { reported_username: entry.reported_username })}
                                            </strong>
                                            <span className={`server-report-status ${entry.status === 'resolved' ? 'is-resolved' : 'is-open'}`}>
                                                {entry.status === 'resolved' ? t('Resolved') : t('Open')}
                                            </span>
                                        </div>
                                        <div className="server-report-subline">
                                            {t('Reported by {{name}} on {{date}}', { name: entry.reporter_username, date: formatDateTime(entry.created_at) })}
                                        </div>
                                        <div className="server-report-tags">
                                            <span className="server-report-tag server-report-tag--reason">
                                                {REPORT_REASONS.find((reason) => reason.value === entry.reason)?.label ?? entry.reason}
                                            </span>
                                            {entry.channel_name && (
                                                <span className="server-report-tag">
                                                    #{entry.channel_name}
                                                </span>
                                            )}
                                        </div>
                                        {entry.message_excerpt && (
                                            <div className="server-report-excerpt" title={messagePreviewText(entry.message_excerpt, 1000)}>
                                                "{messagePreviewText(entry.message_excerpt, 1000)}"
                                            </div>
                                        )}
                                        {entry.details && (
                                            <div className="server-report-excerpt server-report-excerpt--details" title={entry.details}>
                                                {t('Note:')}{' '}{entry.details}
                                            </div>
                                        )}
                                        {entry.resolved_at && entry.resolved_by_username && (
                                            <div className="server-report-subline">
                                                {t('Resolved by {{name}} on {{date}}', { name: entry.resolved_by_username, date: formatDateTime(entry.resolved_at) })}
                                            </div>
                                        )}
                                    </div>
                                    {entry.status === 'open' && (
                                        <div className="server-report-actions">
                                            {entry.message_id && entry.channel_id && onOpenReportedMessage && (
                                                <button
                                                    type="button"
                                                    className="btn btn-secondary btn-sm"
                                                    onClick={() => onOpenReportedMessage(entry)}
                                                >
                                                    {t('Open message')}
                                                </button>
                                            )}
                                            {entry.message_id && onDeleteReportedMessage && (
                                                <button
                                                    type="button"
                                                    className="btn btn-danger-outline btn-sm"
                                                    onClick={() => setReportAction({ kind: 'delete', entry })}
                                                >
                                                    {t('Delete message')}
                                                </button>
                                            )}
                                            {onTimeoutReportedMember && entry.reported_user_id !== currentUserId && (
                                                <button
                                                    type="button"
                                                    className="btn btn-danger-outline btn-sm"
                                                    onClick={() => setReportAction({ kind: 'timeout', entry, durationMinutes: 60, reason: '' })}
                                                >
                                                    {t('Timeout')}{' '}{entry.reported_username}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="btn btn-secondary btn-sm"
                                                disabled={resolveReportInFlightId === entry.id}
                                                onClick={() => onResolveReport(entry.id)}
                                            >
                                                {resolveReportInFlightId === entry.id ? t('Resolving...') : t('Resolve')}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                    {!reportEntriesLoading && (
                        <>
                            <h3 className="server-settings-card__title" style={{ marginTop: 18 }}>{t('Active Timeouts')}</h3>
                            {timeoutEntries && timeoutEntries.length === 0 && (
                                <div className="server-settings-empty-state">
                                    {t('No active timeouts.')}
                                </div>
                            )}
                            {timeoutEntries && timeoutEntries.length > 0 && (
                                <div className="server-report-list">
                                    {timeoutEntries.map((entry) => (
                                        <div key={entry.user_id} className="server-report-row">
                                            <div className="server-report-meta">
                                                <div className="server-report-head">
                                                    <strong>{entry.username}</strong>
                                                    <span className="server-report-status is-open">{t('Timed out')}</span>
                                                </div>
                                                <div className="server-report-subline">
                                                    {entry.timeout_by_username
                                                        ? t('Until {{time}} by {{name}}', { time: formatDateTime(entry.timed_out_until), name: entry.timeout_by_username })
                                                        : t('Until {{time}}', { time: formatDateTime(entry.timed_out_until) })}
                                                </div>
                                                {entry.reason && (
                                                    <div className="server-report-excerpt server-report-excerpt--details" title={entry.reason}>
                                                        {t('Reason:')}{' '}{entry.reason}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="server-report-actions">
                                                <button
                                                    type="button"
                                                    className="btn btn-secondary btn-sm"
                                                    disabled={clearTimeoutInFlightUserId === entry.user_id}
                                                    aria-label={t('Clear timeout for {{username}}', { username: entry.username })}
                                                    onClick={() => onClearTimeout(entry.user_id)}
                                                >
                                                    {clearTimeoutInFlightUserId === entry.user_id ? t('Clearing...') : t('Clear timeout')}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <ServerSettingsVoiceRestrictions serverId={serverId} token={token} />

                            <h3 className="server-settings-card__title" style={{ marginTop: 18 }}>{t('Raid Events')}</h3>
                            {raidEventEntries && raidEventEntries.length === 0 && (
                                <div className="server-settings-empty-state">
                                    {t('No raid events yet.')}
                                </div>
                            )}
                            {raidEventEntries && raidEventEntries.length > 0 && (
                                <div className="server-report-list">
                                    {raidEventEntries.map((entry) => (
                                        <div key={entry.id} className="server-report-row">
                                            <div className="server-report-meta">
                                                <div className="server-report-head">
                                                    <strong>{raidEventLabel(entry.event_type)}</strong>
                                                    <span className="server-report-status is-open">{t('Detected')}</span>
                                                </div>
                                                <div className="server-report-subline">
                                                    {formatDateTime(entry.created_at)}
                                                    {entry.username ? t(' by {{username}}', { username: entry.username }) : ''}
                                                    {entry.channel_name ? t(' in #{{channel_name}}', { channel_name: entry.channel_name }) : ''}
                                                </div>
                                                {entry.metadata != null && (
                                                    <>
                                                        {raidEventSummary(entry.event_type, entry.metadata) && (
                                                            <p className="server-report-excerpt server-report-excerpt--details">
                                                                {raidEventSummary(entry.event_type, entry.metadata)}
                                                            </p>
                                                        )}
                                                        <details className="server-report-event-details">
                                                            <summary>{t('Event details')}</summary>
                                                            <pre>{JSON.stringify(entry.metadata, null, 2)}</pre>
                                                        </details>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </section>
            )}

            {activeTab === 'automod' && serverId && canManageAutoMod && (
                <ServerSettingsAutoMod
                    panelProps={panelProps}
                    serverId={serverId}
                    token={token}
                />
            )}

            {activeTab === 'bans' && canManageBans && (
                <section {...panelProps} className="server-settings-card server-settings-card--audit server-settings-card--stack server-settings-safety-section">
                    <h3 className="server-settings-card__title">{t('Banned Users')}</h3>
                    <div className="server-settings-panel-copy">
                        <p className="server-settings-note">
                            {t('Review blocked members and restore access when a ban is no longer needed.')}
                        </p>
                    </div>
                    {banEntriesError && (
                        <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>
                            {banEntriesError && t(banEntriesError)}
                        </div>
                    )}
                    {banEntriesLoading && (
                        <div className="server-settings-empty-state">
                            {t('Loading banned users...')}
                        </div>
                    )}
                    {!banEntriesLoading && banEntries && banEntries.length === 0 && (
                        <div className="server-settings-empty-state">
                            {t('No banned users.')}
                        </div>
                    )}
                    {!banEntriesLoading && banEntries && banEntries.length > 0 && (
                        <div className="server-settings-ban-list">
                            {banEntries.map((entry) => (
                                <div key={entry.user_id} className="server-settings-ban-row">
                                    <div className="server-settings-ban-meta">
                                        <strong>{entry.username}</strong>
                                        <span>
                                            {t('Banned by {{name}} on {{date}}', { name: entry.banned_by_username, date: formatDateTime(entry.created_at) })}
                                        </span>
                                        {entry.reason && (
                                            <span className="server-settings-ban-reason">{t('Reason:')}{' '}{entry.reason}</span>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        disabled={unbanInFlightUserId === entry.user_id}
                                        aria-label={t('Unban {{username}}', { username: entry.username })}
                                        onClick={() => onUnban(entry.user_id)}
                                    >
                                        {unbanInFlightUserId === entry.user_id ? t('Unbanning...') : t('Unban')}
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            )}
            {reportAction && typeof document !== 'undefined' && createPortal((
                <div className="modal-overlay" onClick={() => setReportAction(null)}>
                    <ModalSurface
                        name={reportAction.kind === 'delete' ? t('Delete reported message') : t('Timeout member')}
                        className="modal confirm-modal"
                        onClick={(e) => e.stopPropagation()}
                        onEscape={() => setReportAction(null)}
                    >
                        <h2>{reportAction.kind === 'delete' ? t('Delete reported message') : t('Timeout member')}</h2>
                        {reportAction.kind === 'delete' ? (
                            <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                                {reportAction.entry.channel_name
                                    ? tRich('Delete the message from {{name}} in #{{channel}}? This cannot be undone.', { name: <strong>{reportAction.entry.reported_username}</strong>, channel: reportAction.entry.channel_name })
                                    : tRich('Delete the message from {{name}}? This cannot be undone.', { name: <strong>{reportAction.entry.reported_username}</strong> })}
                            </p>
                        ) : (
                            <>
                                <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                                    {tRich('Timeout {{name}} from sending messages and talking in voice.', { name: <strong>{reportAction.entry.reported_username}</strong> })}
                                </p>
                                <div className="form-group">
                                    <label htmlFor="report-timeout-duration">{t('Duration')}</label>
                                    <select
                                        id="report-timeout-duration"
                                        value={reportAction.durationMinutes}
                                        onChange={(e) => setReportAction((prev) => prev?.kind === 'timeout' ? { ...prev, durationMinutes: Number(e.target.value) } : prev)}
                                    >
                                        <option value={5}>{t('5 minutes')}</option>
                                        <option value={60}>{t('1 hour')}</option>
                                        <option value={1440}>{t('24 hours')}</option>
                                        <option value={10080}>{t('7 days')}</option>
                                    </select>
                                </div>
                                <div className="form-group">
                                    <label htmlFor="report-timeout-reason">{t('Reason')}</label>
                                    <AutoGrowTextarea
                                        id="report-timeout-reason"
                                        value={reportAction.reason}
                                        maxLength={500}
                                        rows={3}
                                        onChange={(e) => setReportAction((prev) => prev?.kind === 'timeout' ? { ...prev, reason: e.target.value } : prev)}
                                        placeholder={t('Optional moderation note')}
                                    />
                                </div>
                            </>
                        )}
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setReportAction(null)}>
                                {t('Cancel')}
                            </button>
                            <button type="button" className="btn btn-danger" disabled={reportActionBusy} onClick={() => void runReportAction()}>
                                {reportAction.kind === 'delete' ? t('Delete message') : t('Timeout user')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            ), document.body)}
        </>
    )
}
