import { t } from './i18n'
import type { Channel } from './api'

/** A permission a channel or category override can allow or deny (server `CHANNEL_OVERRIDABLE`). */
export type ChannelPermissionOption = {
    label: string
    bit: number
    /** Channel types the permission does anything in. */
    appliesTo: ReadonlyArray<Channel['channel_type']>
}

const BOTH: ReadonlyArray<Channel['channel_type']> = ['text', 'voice']

export const CHANNEL_PERMISSION_OPTIONS: ReadonlyArray<ChannelPermissionOption> = [
    { label: t('View Channel'), bit: 1 << 0, appliesTo: BOTH },
    { label: t('Manage Channel'), bit: 1 << 3, appliesTo: BOTH },
    { label: t('Send Messages'), bit: 1 << 7, appliesTo: ['text'] },
    { label: t('Manage Messages'), bit: 1 << 8, appliesTo: ['text'] },
    { label: t('Manage Pins'), bit: 1 << 9, appliesTo: ['text'] },
    { label: t('Connect to Voice'), bit: 1 << 10, appliesTo: ['voice'] },
    { label: t('Mute Members'), bit: 1 << 11, appliesTo: ['voice'] },
    { label: t('Deafen Members'), bit: 1 << 12, appliesTo: ['voice'] },
    { label: t('Move Members'), bit: 1 << 13, appliesTo: ['voice'] },
]

/**
 * Permissions shown for an override. A channel shows only what works in its type; a category
 * holds both kinds of channels, so its override shows every permission.
 */
export function channelPermissionOptions(
    channelType: Channel['channel_type'],
    scope: 'channel' | 'category',
): ChannelPermissionOption[] {
    if (scope === 'category') return [...CHANNEL_PERMISSION_OPTIONS]
    return CHANNEL_PERMISSION_OPTIONS.filter((option) => option.appliesTo.includes(channelType))
}
