import { t } from './i18n'
const RAID_LABELS: Record<string, string> = {
    message_burst: t('Message burst detected'),
    invite_spike: t('Invite spike detected'),
    join_burst: t('Rapid joins detected'),
    new_account_join_burst: t('Rapid new-account joins detected'),
}

export function readableEventName(value: string): string {
    const words = value.replaceAll('_', ' ').trim()
    return words ? words[0].toUpperCase() + words.slice(1) : t('Unknown event')
}

export function raidEventLabel(eventType: string): string {
    const type = eventType.replace(/^raid_/, '')
    return Object.hasOwn(RAID_LABELS, type) ? RAID_LABELS[type] : readableEventName(type)
}

export function raidEventSummary(eventType: string, metadata: unknown): string | null {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
    const fields = metadata as Record<string, unknown>
    const counts: Record<string, [string, (count: number) => string]> = {
        message_burst: ['message_count', (count) => t('{{count}} messages', { count })],
        invite_spike: ['invite_count', (count) => t('{{count}} invites', { count })],
        join_burst: ['join_count', (count) => t('{{count}} joins', { count })],
        new_account_join_burst: ['new_account_join_count', (count) => t('{{count}} new-account joins', { count })],
    }
    const type = eventType.replace(/^raid_/, '')
    const spec = Object.hasOwn(counts, type) ? counts[type] : null
    if (!spec) return null
    const count = fields[spec[0]]
    const seconds = fields.window_seconds
    const minutes = fields.window_minutes
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return null
    const window = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
        ? t('{{count}} seconds', { count: seconds })
        : typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
            ? t('{{count}} minutes', { count: minutes }) : null
    return window ? t('{{amount}} in {{window}}', { amount: spec[1](count), window }) : spec[1](count)
}
