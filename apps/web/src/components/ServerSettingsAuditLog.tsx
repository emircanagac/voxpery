import { t } from '../i18n'
import type { AuditLogEntry } from '../api'
import { raidEventLabel, raidEventSummary, readableEventName } from '../moderationEventText'
import { formatDateTime } from '../dateFormat'

type ServerSettingsAuditLogProps = {
    entries: AuditLogEntry[]
    memberUsernameById: Map<string, string>
    actionFilter: string
    onActionFilterChange: (action: string) => void
    hasMore: boolean
    loadingMore: boolean
    onLoadMore: () => void
}

/** Every action the server writes to a server's audit log, grouped as the filter shows them. */
const AUDIT_ACTION_OPTIONS = [
    { value: '', label: t('All actions') },
    { value: 'member_ban', label: t('Members: ban') },
    { value: 'member_unban', label: t('Members: unban') },
    { value: 'member_kick', label: t('Members: kick') },
    { value: 'member_timeout_create', label: t('Members: timeout') },
    { value: 'member_timeout_clear', label: t('Members: remove timeout') },
    { value: 'member_role_change', label: t('Members: roles') },
    { value: 'message_edit', label: t('Messages: edit') },
    { value: 'message_pin', label: t('Messages: pin') },
    { value: 'message_unpin', label: t('Messages: unpin') },
    { value: 'report_resolve', label: t('Reports: resolve') },
    { value: 'channel_create', label: t('Channels: create') },
    { value: 'channel_update', label: t('Channels: edit') },
    { value: 'channel_delete', label: t('Channels: delete') },
    { value: 'channel_reorder', label: t('Channels: reorder') },
    { value: 'category_create', label: t('Categories: create') },
    { value: 'category_rename', label: t('Categories: rename') },
    { value: 'category_delete', label: t('Categories: delete') },
    { value: 'category_reorder', label: t('Categories: reorder') },
    { value: 'role_create', label: t('Roles: create') },
    { value: 'role_update', label: t('Roles: edit') },
    { value: 'role_reorder', label: t('Roles: reorder') },
    { value: 'role_delete', label: t('Roles: delete') },
    { value: 'channel_override_update', label: t('Permissions: channel override') },
    { value: 'channel_override_delete', label: t('Permissions: remove channel override') },
    { value: 'category_override_update', label: t('Permissions: category override') },
    { value: 'category_override_delete', label: t('Permissions: remove category override') },
    { value: 'voice_member_mute', label: t('Voice: server mute') },
    { value: 'voice_member_unmute', label: t('Voice: server unmute') },
    { value: 'voice_member_deafen', label: t('Voice: server deafen') },
    { value: 'voice_member_undeafen', label: t('Voice: server undeafen') },
    { value: 'voice_member_disconnect', label: t('Voice: disconnect') },
    { value: 'voice_member_move', label: t('Voice: move') },
    { value: 'automod_message_block', label: t('AutoMod: blocked message') },
    { value: 'automod_rule_create', label: t('AutoMod: create rule') },
    { value: 'automod_rule_update', label: t('AutoMod: edit rule') },
    { value: 'automod_rule_delete', label: t('AutoMod: delete rule') },
    { value: 'raid_message_burst', label: t('Raid alerts: message burst') },
    { value: 'raid_invite_spike', label: t('Raid alerts: invite spike') },
    { value: 'raid_join_burst', label: t('Raid alerts: rapid joins') },
    { value: 'raid_new_account_join_burst', label: t('Raid alerts: rapid new-account joins') },
    { value: 'server_update', label: t('Server: settings') },
    { value: 'invite_rotate', label: t('Server: reset invite link') },
    { value: 'server_onboarding_update', label: t('Server: welcome guide') },
    { value: 'server_rule_create', label: t('Server: add rule') },
    { value: 'server_rule_delete', label: t('Server: delete rule') },
]

/** What a channel edit changed. Entries from before v0.8.0 (`channel_rename`) carry no list. */
function channelUpdateChanges(details: Record<string, unknown> | null | undefined) {
    if (Array.isArray(details?.changes)) {
        return details.changes.filter((item): item is string => typeof item === 'string')
    }
    const changes: string[] = []
    const differs = (key: string) => (details?.[`old_${key}`] ?? null) !== (details?.[`new_${key}`] ?? null)
    if (differs('name')) changes.push('name')
    if (details && ('old_description' in details || 'new_description' in details) && differs('description')) {
        changes.push('description')
    }
    if (details && ('old_category' in details || 'new_category' in details) && differs('category')) {
        changes.push('category')
    }
    return changes
}

function channelUpdateText(details: Record<string, unknown> | null | undefined) {
    const oldName = textDetail(details, 'old_name')
    const newName = textDetail(details, 'new_name') ?? oldName
    const newCategory = textDetail(details, 'new_category')
    const changes = channelUpdateChanges(details)
    const only = changes.length === 1 ? changes[0] : null
    const target = newName ? `#${newName}` : t('Unknown Channel')
    const moved = newCategory ? t('to {{category}}', { category: newCategory }) : t('out of its category')
    if (only === 'name') {
        return {
            actionText: t('Renamed channel'),
            targetDesc: oldName && newName ? t('#{{old}} to #{{new}}', { old: oldName, new: newName }) : t('Unknown Channel'),
            contextText: null,
        }
    }
    if (only === 'category') return { actionText: t('Moved channel'), targetDesc: target, contextText: moved }
    const parts = changes.map((change) => {
        if (change === 'name') return oldName ? t('renamed from #{{name}}', { name: oldName }) : t('renamed')
        if (change === 'description') return t('description changed')
        if (change === 'category') return t('moved {{where}}', { where: moved })
        return null
    }).filter(Boolean)
    return { actionText: t('Edited channel'), targetDesc: target, contextText: parts.join(' · ') || null }
}

function textDetail(details: Record<string, unknown> | null | undefined, key: string) {
    const value = details?.[key]
    return typeof value === 'string' && value.trim() ? value : null
}

const PERMISSION_LABELS: Record<string, string> = {
    VIEW_SERVER: t('View server'),
    MANAGE_SERVER: t('Full admin'),
    MANAGE_ROLES: t('Manage roles'),
    MANAGE_CHANNELS: t('Manage channels'),
    KICK_MEMBERS: t('Kick members'),
    BAN_MEMBERS: t('Ban members'),
    VIEW_AUDIT_LOG: t('View audit log'),
    SEND_MESSAGES: t('Send messages'),
    MANAGE_MESSAGES: t('Manage messages'),
    MANAGE_PINS: t('Manage pins'),
    CONNECT_VOICE: t('Connect voice'),
    MUTE_MEMBERS: t('Mute members'),
    DEAFEN_MEMBERS: t('Deafen members'),
    MOVE_MEMBERS: t('Move members'),
}

function permissionLabel(name: string) {
    const known = PERMISSION_LABELS[name]
    if (known) return known
    const words = name.toLowerCase().replace(/_/g, ' ')
    return words.charAt(0).toUpperCase() + words.slice(1)
}

function permissionList(value: unknown) {
    if (!Array.isArray(value)) return []
    return value.filter((item): item is string => typeof item === 'string').map(permissionLabel)
}

/** "allowed: A, B · denied: C" for an override change, or null when nothing is set. */
function overrideSummary(details: Record<string, unknown> | null | undefined) {
    const allow = permissionList(details?.allow)
    const deny = permissionList(details?.deny)
    const parts = [
        allow.length ? t('allowed: {{permissions}}', { permissions: allow.join(', ') }) : null,
        deny.length ? t('denied: {{permissions}}', { permissions: deny.join(', ') }) : null,
    ].filter(Boolean)
    return parts.length ? parts.join(' · ') : null
}

/** What changed in a role edit: rename, color and permissions gained or lost. */
function roleUpdateSummary(details: Record<string, unknown> | null | undefined) {
    const parts: string[] = []
    const oldName = textDetail(details, 'old_name')
    const newName = textDetail(details, 'new_name')
    if (oldName && newName) parts.push(t('renamed from {{name}}', { name: oldName }))
    if (details && 'new_color' in details) parts.push(t('color changed'))
    const permissions = details?.permissions as Record<string, unknown> | undefined
    const added = permissionList(permissions?.added)
    const removed = permissionList(permissions?.removed)
    if (added.length) parts.push(t('granted {{permissions}}', { permissions: added.join(', ') }))
    if (removed.length) parts.push(t('revoked {{permissions}}', { permissions: removed.join(', ') }))
    return parts.length ? parts.join(' · ') : null
}

function toAuditText(
    entry: AuditLogEntry,
    targetName: string | null,
    details: Record<string, unknown> | null | undefined,
) {
    let actionText = readableEventName(entry.action)
    let targetDesc = targetName
    const channelName = entry.channel_name ?? textDetail(details, 'channel_name')
    let contextText = channelName ? t('in {{channel}}', { channel: channelName }) : null

    switch (entry.action) {
        case 'channel_create':
            actionText = t('Created channel')
            targetDesc = textDetail(details, 'name') ? `#${textDetail(details, 'name')}` : t('Unknown Channel')
            contextText = null
            break
        case 'channel_delete':
            actionText = t('Deleted channel')
            targetDesc = textDetail(details, 'name') ? `#${textDetail(details, 'name')}` : t('Unknown Channel')
            contextText = null
            break
        case 'channel_update':
        case 'channel_rename':
            ({ actionText, targetDesc, contextText } = channelUpdateText(details))
            break
        case 'message_edit':
            actionText = t('Edited a message')
            targetDesc = null
            break
        case 'report_resolve':
            actionText = t('Resolved a report')
            targetDesc = null
            contextText = null
            break
        case 'automod_message_block': {
            actionText = t('AutoMod blocked a message')
            targetDesc = null
            const rule = textDetail(details, 'rule_name')
            contextText = [contextText, rule ? t('rule: {{rule}}', { rule }) : null].filter(Boolean).join(' · ') || null
            break
        }
        case 'automod_rule_create':
        case 'automod_rule_update':
        case 'automod_rule_delete':
            actionText = entry.action === 'automod_rule_create'
                ? t('Created AutoMod rule')
                : entry.action === 'automod_rule_update' ? t('Edited AutoMod rule') : t('Deleted AutoMod rule')
            targetDesc = textDetail(details, 'name') ?? t('Unknown rule')
            contextText = null
            break
        case 'server_onboarding_update':
            actionText = t('Updated the welcome guide')
            targetDesc = null
            contextText = null
            break
        case 'server_rule_create':
        case 'server_rule_delete':
            actionText = entry.action === 'server_rule_create' ? t('Added a server rule') : t('Deleted a server rule')
            targetDesc = null
            contextText = null
            break
        case 'server_update':
            actionText = t('Updated server settings')
            targetDesc = null
            contextText = null
            break
        case 'invite_rotate':
            actionText = t('Reset the invite link')
            targetDesc = null
            contextText = null
            break
        case 'category_rename': {
            actionText = t('Renamed category')
            const oldName = textDetail(details, 'old_name')
            const newName = textDetail(details, 'new_name')
            targetDesc = oldName && newName ? t('{{old}} to {{new}}', { old: oldName, new: newName }) : t('Unknown category')
            contextText = null
            break
        }
        case 'category_create':
        case 'category_delete':
            actionText = entry.action === 'category_create' ? t('Created category') : t('Deleted category')
            targetDesc = textDetail(details, 'name') ?? t('Unknown category')
            contextText = null
            break
        case 'role_create':
            actionText = t('Created role')
            targetDesc = textDetail(details, 'name') ?? t('Unknown role')
            contextText = permissionList(details?.permissions).join(', ') || null
            break
        case 'role_update':
            actionText = t('Edited role')
            targetDesc = textDetail(details, 'name') ?? t('Unknown role')
            contextText = roleUpdateSummary(details)
            break
        case 'role_delete':
            actionText = t('Deleted role')
            targetDesc = textDetail(details, 'name') ?? t('Unknown role')
            contextText = null
            break
        case 'role_reorder':
            actionText = t('Reordered roles')
            targetDesc = null
            contextText = null
            break
        case 'channel_override_update':
        case 'category_override_update':
        case 'channel_override_delete':
        case 'category_override_delete': {
            const removed = entry.action.endsWith('_delete')
            actionText = removed ? t('Removed permission override for') : t('Changed permissions for')
            targetDesc = textDetail(details, 'role_name') ?? t('Unknown role')
            const place = entry.action.startsWith('channel_')
                ? (channelName ? `#${channelName}` : t('a channel'))
                : (textDetail(details, 'category') ?? t('a category'))
            const summary = removed ? null : overrideSummary(details)
            contextText = [t('in {{channel}}', { channel: place }), summary].filter(Boolean).join(' · ')
            break
        }
        case 'channel_reorder': {
            actionText = t('Reordered channels')
            targetDesc = null
            const moved = Array.isArray(details?.channels) ? details.channels.length : 0
            contextText = moved ? (moved === 1 ? t('{{count}} channel moved', { count: moved }) : t('{{count}} channels moved', { count: moved })) : null
            break
        }
        case 'category_reorder':
            actionText = t('Reordered categories')
            targetDesc = null
            contextText = null
            break
        case 'member_ban':
            actionText = t('Banned')
            break
        case 'member_unban':
            actionText = t('Unbanned')
            break
        case 'member_timeout_create':
            actionText = t('Timed out')
            break
        case 'member_timeout_clear':
            actionText = t('Removed timeout from')
            break
        case 'member_kick':
            actionText = t('Kicked')
            break
        case 'member_role_change':
            actionText = t('Updated roles for')
            break
        case 'message_pin':
            actionText = t('Pinned a message')
            targetDesc = null
            break
        case 'message_unpin':
            actionText = t('Unpinned a message')
            targetDesc = null
            break
        case 'voice_member_mute':
            actionText = t('Server muted')
            break
        case 'voice_member_unmute':
            actionText = t('Removed server mute from')
            break
        case 'voice_member_deafen':
            actionText = t('Server deafened')
            break
        case 'voice_member_undeafen':
            actionText = t('Removed server deafen from')
            break
        case 'voice_member_disconnect':
            actionText = t('Disconnected')
            break
        case 'voice_member_move': {
            actionText = t('Moved')
            const source = textDetail(details, 'source_channel_name') ?? t('Unknown channel')
            const destination = textDetail(details, 'destination_channel_name')
                ?? entry.channel_name
                ?? t('Unknown channel')
            contextText = t('from {{source}} to {{destination}}', { source, destination })
            break
        }
        default:
            if (entry.action.startsWith('raid_')) {
                actionText = raidEventLabel(entry.action)
                const summary = raidEventSummary(entry.action, details)
                contextText = [summary, contextText].filter(Boolean).join(' · ') || null
            }
    }

    return { actionText, targetDesc, contextText }
}

export default function ServerSettingsAuditLog({
    entries,
    memberUsernameById,
    actionFilter,
    onActionFilterChange,
    hasMore,
    loadingMore,
    onLoadMore,
}: ServerSettingsAuditLogProps) {
    return (
        <>
            <div className="server-settings-audit-toolbar">
                <label>
                    <span>{t('Action')}</span>
                    <select
                        aria-label={t('Filter audit log by action')}
                        value={actionFilter}
                        onChange={(event) => onActionFilterChange(event.target.value)}
                    >
                        {AUDIT_ACTION_OPTIONS.map((option) => (
                            <option key={option.value || 'all'} value={option.value}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                </label>
            </div>

            {entries.length === 0 ? (
                <div className="server-settings-empty-state">{t('No audit entries match this filter.')}</div>
            ) : (
                <div className="server-settings-audit-list">
                    {entries.map((entry) => {
                        const actorName = entry.actor_username ?? memberUsernameById.get(entry.actor_id) ?? t('Unknown User')
                        const targetName = entry.resource_username
                            ?? (entry.resource_id ? memberUsernameById.get(entry.resource_id) ?? null : null)
                        const details = entry.details as Record<string, unknown> | null | undefined
                        const { actionText, targetDesc, contextText } = toAuditText(entry, targetName, details)
                        // Bans, kicks and timeouts keep their reason in the entry details.
                        const reason = entry.reason ?? textDetail(details, 'reason')

                        return (
                            <div key={entry.id} className="server-settings-audit-row">
                                <div className="server-settings-audit-row__top">
                                    <div className="server-settings-audit-row__summary">
                                        <strong className="server-settings-audit-row__actor">{actorName}</strong>
                                        <span className="server-settings-audit-row__action">{actionText}</span>
                                        {targetDesc && (
                                            <strong className="server-settings-audit-row__target">{targetDesc}</strong>
                                        )}
                                        {contextText && (
                                            <span className="server-settings-audit-row__context">{contextText}</span>
                                        )}
                                    </div>
                                    <time className="server-settings-audit-row__time" dateTime={entry.at}>
                                        {formatDateTime(entry.at)}
                                    </time>
                                </div>
                                {reason && (
                                    <div className="server-settings-audit-row__reason">
                                        <span>{t('Reason')}</span>
                                        <p>{reason}</p>
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
            )}

            {hasMore && (
                <div className="server-settings-audit-actions">
                    <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={onLoadMore}
                        disabled={loadingMore}
                    >
                        {loadingMore ? t('Loading…') : t('Load older entries')}
                    </button>
                </div>
            )}
        </>
    )
}
