import { t } from './i18n'
import type { Channel } from './api'

/** A permission a channel or category override can allow or deny (server `CHANNEL_OVERRIDABLE`). */
export type ChannelPermissionOption = {
    label: string
    /** What it lets a role do, in one short sentence. */
    hint: string
    bit: number
    /** Channel types the permission does anything in. */
    appliesTo: ReadonlyArray<Channel['channel_type']>
}

const BOTH: ReadonlyArray<Channel['channel_type']> = ['text', 'voice']

export const CHANNEL_PERMISSION_OPTIONS: ReadonlyArray<ChannelPermissionOption> = [
    { label: t('View channel'), hint: t('See the channel and what is in it.'), bit: 1 << 0, appliesTo: BOTH },
    { label: t('Manage channel'), hint: t('Change its name, category and description.'), bit: 1 << 3, appliesTo: BOTH },
    { label: t('Send messages'), hint: t('Write in this channel.'), bit: 1 << 7, appliesTo: ['text'] },
    { label: t('Manage messages'), hint: t('Delete messages of other people.'), bit: 1 << 8, appliesTo: ['text'] },
    { label: t('Manage pins'), hint: t('Pin and unpin messages.'), bit: 1 << 9, appliesTo: ['text'] },
    { label: t('Connect to voice'), hint: t('Join and talk.'), bit: 1 << 10, appliesTo: ['voice'] },
    { label: t('Mute members'), hint: t('Mute others for everyone.'), bit: 1 << 11, appliesTo: ['voice'] },
    { label: t('Deafen members'), hint: t('Stop others from hearing.'), bit: 1 << 12, appliesTo: ['voice'] },
    { label: t('Move members'), hint: t('Move others to another voice channel.'), bit: 1 << 13, appliesTo: ['voice'] },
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
