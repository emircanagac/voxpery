import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Ban, Flag, ShieldAlert } from 'lucide-react'
import ModalSurface from './ModalSurface'
import ServerSettingsAutoMod from './ServerSettingsAutoMod'
import ServerSettingsVoiceRestrictions from './ServerSettingsVoiceRestrictions'
import type { AuthToken, RaidEventEntry, ServerBanEntry, ServerReportEntry, ServerTimeoutEntry } from '../api'
import { raidEventLabel, raidEventSummary } from '../moderationEventText'
import { formatDateTime } from '../dateFormat'
import { messagePreviewText } from '../replyPreview'

export type SafetySettingsTab = 'reports' | 'automod' | 'bans'

type ReportReason = 'spam' | 'harassment' | 'inappropriate_content' | 'impersonation' | 'other'

const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
    { value: 'spam', label: 'Spam' },
    { value: 'harassment', label: 'Harassment' },
    { value: 'inappropriate_content', label: 'Inappropriate content' },
    { value: 'impersonation', label: 'Impersonation' },
    { value: 'other', label: 'Other' },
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
    return (
        <>
            <div className="server-settings-subnav" role="tablist" aria-label="Safety sections">
                {canViewReports && (
                    <button
                        type="button"
                        className={`server-settings-subnav__item ${activeTab === 'reports' ? 'server-settings-subnav__item--active' : ''}`}
                        onClick={() => onTabChange('reports')}
                    >
                        <Flag size={15} />
                        <span>Reports</span>
                    </button>
                )}
                {canManageAutoMod && (
                    <button
                        type="button"
                        className={`server-settings-subnav__item ${activeTab === 'automod' ? 'server-settings-subnav__item--active' : ''}`}
                        onClick={() => onTabChange('automod')}
                    >
                        <ShieldAlert size={15} />
                        <span>AutoMod</span>
                    </button>
                )}
                {canManageBans && (
                    <button
                        type="button"
                        className={`server-settings-subnav__item ${activeTab === 'bans' ? 'server-settings-subnav__item--active' : ''}`}
                        onClick={() => onTabChange('bans')}
                    >
                        <Ban size={15} />
                        <span>Bans</span>
                    </button>
                )}
            </div>

            {activeTab === 'reports' && canViewReports && (
                <section className="server-settings-card server-settings-card--audit server-settings-card--stack server-settings-safety-section">
                    <h3 className="server-settings-card__title">Reports</h3>
                    <div className="server-settings-panel-copy">
                        <p className="server-settings-note">
                            Review user and message reports submitted by the community, then resolve them once handled.
                        </p>
                    </div>
                    {reportEntriesError && (
                        <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>
                            {reportEntriesError}
                        </div>
                    )}
                    {reportEntriesLoading && (
                        <div className="server-settings-empty-state">
                            Loading reports...
                        </div>
                    )}
                    {!reportEntriesLoading && reportEntries && reportEntries.length === 0 && (
                        <div className="server-settings-empty-state">
                            No reports yet.
                        </div>
                    )}
                    {!reportEntriesLoading && reportEntries && reportEntries.length > 0 && (
                        <div className="server-report-list">
                            {reportEntries.map((entry) => (
                                <div key={entry.id} className="server-report-row">
                                    <div className="server-report-meta">
                                        <div className="server-report-head">
                                            <strong>
                                                {entry.message_id ? `Message report: ${entry.reported_username}` : `User report: ${entry.reported_username}`}
                                            </strong>
                                            <span className={`server-report-status ${entry.status === 'resolved' ? 'is-resolved' : 'is-open'}`}>
                                                {entry.status === 'resolved' ? 'Resolved' : 'Open'}
                                            </span>
                                        </div>
                                        <div className="server-report-subline">
                                            Reported by {entry.reporter_username} on {formatDateTime(entry.created_at)}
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
                                                Note: {entry.details}
                                            </div>
                                        )}
                                        {entry.resolved_at && entry.resolved_by_username && (
                                            <div className="server-report-subline">
                                                Resolved by {entry.resolved_by_username} on {formatDateTime(entry.resolved_at)}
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
                                                    Open message
                                                </button>
                                            )}
                                            {entry.message_id && onDeleteReportedMessage && (
                                                <button
                                                    type="button"
                                                    className="btn btn-danger-outline btn-sm"
                                                    onClick={() => setReportAction({ kind: 'delete', entry })}
                                                >
                                                    Delete message
                                                </button>
                                            )}
                                            {onTimeoutReportedMember && (
                                                <button
                                                    type="button"
                                                    className="btn btn-danger-outline btn-sm"
                                                    onClick={() => setReportAction({ kind: 'timeout', entry, durationMinutes: 60, reason: '' })}
                                                >
                                                    Timeout {entry.reported_username}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                className="btn btn-secondary btn-sm"
                                                disabled={resolveReportInFlightId === entry.id}
                                                onClick={() => onResolveReport(entry.id)}
                                            >
                                                {resolveReportInFlightId === entry.id ? 'Resolving...' : 'Resolve'}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                    {!reportEntriesLoading && (
                        <>
                            <h3 className="server-settings-card__title" style={{ marginTop: 18 }}>Active Timeouts</h3>
                            {timeoutEntries && timeoutEntries.length === 0 && (
                                <div className="server-settings-empty-state">
                                    No active timeouts.
                                </div>
                            )}
                            {timeoutEntries && timeoutEntries.length > 0 && (
                                <div className="server-report-list">
                                    {timeoutEntries.map((entry) => (
                                        <div key={entry.user_id} className="server-report-row">
                                            <div className="server-report-meta">
                                                <div className="server-report-head">
                                                    <strong>{entry.username}</strong>
                                                    <span className="server-report-status is-open">Timed out</span>
                                                </div>
                                                <div className="server-report-subline">
                                                    Until {formatDateTime(entry.timed_out_until)}
                                                    {entry.timeout_by_username ? ` by ${entry.timeout_by_username}` : ''}
                                                </div>
                                                {entry.reason && (
                                                    <div className="server-report-excerpt server-report-excerpt--details" title={entry.reason}>
                                                        Reason: {entry.reason}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="server-report-actions">
                                                <button
                                                    type="button"
                                                    className="btn btn-secondary btn-sm"
                                                    disabled={clearTimeoutInFlightUserId === entry.user_id}
                                                    aria-label={`Clear timeout for ${entry.username}`}
                                                    onClick={() => onClearTimeout(entry.user_id)}
                                                >
                                                    {clearTimeoutInFlightUserId === entry.user_id ? 'Clearing...' : 'Clear timeout'}
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <ServerSettingsVoiceRestrictions serverId={serverId} token={token} />

                            <h3 className="server-settings-card__title" style={{ marginTop: 18 }}>Raid Events</h3>
                            {raidEventEntries && raidEventEntries.length === 0 && (
                                <div className="server-settings-empty-state">
                                    No raid events yet.
                                </div>
                            )}
                            {raidEventEntries && raidEventEntries.length > 0 && (
                                <div className="server-report-list">
                                    {raidEventEntries.map((entry) => (
                                        <div key={entry.id} className="server-report-row">
                                            <div className="server-report-meta">
                                                <div className="server-report-head">
                                                    <strong>{raidEventLabel(entry.event_type)}</strong>
                                                    <span className="server-report-status is-open">Detected</span>
                                                </div>
                                                <div className="server-report-subline">
                                                    {formatDateTime(entry.created_at)}
                                                    {entry.username ? ` by ${entry.username}` : ''}
                                                    {entry.channel_name ? ` in #${entry.channel_name}` : ''}
                                                </div>
                                                {entry.metadata != null && (
                                                    <>
                                                        {raidEventSummary(entry.event_type, entry.metadata) && (
                                                            <p className="server-report-excerpt server-report-excerpt--details">
                                                                {raidEventSummary(entry.event_type, entry.metadata)}
                                                            </p>
                                                        )}
                                                        <details className="server-report-event-details">
                                                            <summary>Event details</summary>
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
                    serverId={serverId}
                    token={token}
                />
            )}

            {activeTab === 'bans' && canManageBans && (
                <section className="server-settings-card server-settings-card--audit server-settings-card--stack server-settings-safety-section">
                    <h3 className="server-settings-card__title">Banned Users</h3>
                    <div className="server-settings-panel-copy">
                        <p className="server-settings-note">
                            Review blocked members and restore access when a ban is no longer needed.
                        </p>
                    </div>
                    {banEntriesError && (
                        <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>
                            {banEntriesError}
                        </div>
                    )}
                    {banEntriesLoading && (
                        <div className="server-settings-empty-state">
                            Loading banned users...
                        </div>
                    )}
                    {!banEntriesLoading && banEntries && banEntries.length === 0 && (
                        <div className="server-settings-empty-state">
                            No banned users.
                        </div>
                    )}
                    {!banEntriesLoading && banEntries && banEntries.length > 0 && (
                        <div className="server-settings-ban-list">
                            {banEntries.map((entry) => (
                                <div key={entry.user_id} className="server-settings-ban-row">
                                    <div className="server-settings-ban-meta">
                                        <strong>{entry.username}</strong>
                                        <span>
                                            Banned by {entry.banned_by_username} on {formatDateTime(entry.created_at)}
                                        </span>
                                        {entry.reason && (
                                            <span className="server-settings-ban-reason">Reason: {entry.reason}</span>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        disabled={unbanInFlightUserId === entry.user_id}
                                        aria-label={`Unban ${entry.username}`}
                                        onClick={() => onUnban(entry.user_id)}
                                    >
                                        {unbanInFlightUserId === entry.user_id ? 'Unbanning...' : 'Unban'}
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
                        name={reportAction.kind === 'delete' ? 'Delete reported message' : 'Timeout member'}
                        className="modal confirm-modal"
                        onClick={(e) => e.stopPropagation()}
                        onEscape={() => setReportAction(null)}
                    >
                        <h2>{reportAction.kind === 'delete' ? 'Delete reported message' : 'Timeout member'}</h2>
                        {reportAction.kind === 'delete' ? (
                            <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                                Delete the message from <strong>{reportAction.entry.reported_username}</strong>
                                {reportAction.entry.channel_name ? <> in #{reportAction.entry.channel_name}</> : null}? This cannot be undone.
                            </p>
                        ) : (
                            <>
                                <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                                    Timeout <strong>{reportAction.entry.reported_username}</strong> from sending messages and talking in voice.
                                </p>
                                <div className="form-group">
                                    <label htmlFor="report-timeout-duration">Duration</label>
                                    <select
                                        id="report-timeout-duration"
                                        value={reportAction.durationMinutes}
                                        onChange={(e) => setReportAction((prev) => prev?.kind === 'timeout' ? { ...prev, durationMinutes: Number(e.target.value) } : prev)}
                                    >
                                        <option value={5}>5 minutes</option>
                                        <option value={60}>1 hour</option>
                                        <option value={1440}>24 hours</option>
                                        <option value={10080}>7 days</option>
                                    </select>
                                </div>
                                <div className="form-group">
                                    <label htmlFor="report-timeout-reason">Reason</label>
                                    <textarea
                                        id="report-timeout-reason"
                                        value={reportAction.reason}
                                        maxLength={500}
                                        rows={3}
                                        onChange={(e) => setReportAction((prev) => prev?.kind === 'timeout' ? { ...prev, reason: e.target.value } : prev)}
                                        placeholder="Optional moderation note"
                                    />
                                </div>
                            </>
                        )}
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setReportAction(null)}>
                                Cancel
                            </button>
                            <button type="button" className="btn btn-danger" disabled={reportActionBusy} onClick={() => void runReportAction()}>
                                {reportAction.kind === 'delete' ? 'Delete message' : 'Timeout user'}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            ), document.body)}
        </>
    )
}
