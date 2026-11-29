import { describe, expect, it } from 'vitest'
import { CHANNEL_PERMISSION_OPTIONS, channelPermissionOptions } from './channelPermissionOptions'

const labels = (options: { label: string }[]) => options.map((option) => option.label)

describe('channelPermissionOptions', () => {
    it('offers every permission the server accepts in a channel override', () => {
        // Mirrors `Permissions::CHANNEL_OVERRIDABLE` in apps/server/src/services/permissions.rs.
        const overridable = (1 << 0) | (1 << 3) | (1 << 7) | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11) | (1 << 12) | (1 << 13)
        const offered = CHANNEL_PERMISSION_OPTIONS.reduce((bits, option) => bits | option.bit, 0)
        expect(offered).toBe(overridable)
    })

    it('shows text permissions, including Manage Pins, for a text channel', () => {
        expect(labels(channelPermissionOptions('text', 'channel'))).toEqual([
            'View Channel', 'Manage Channel', 'Send Messages', 'Manage Messages', 'Manage Pins',
        ])
    })

    it('shows voice permissions for a voice channel', () => {
        expect(labels(channelPermissionOptions('voice', 'channel'))).toEqual([
            'View Channel', 'Manage Channel', 'Connect to Voice', 'Mute Members', 'Deafen Members', 'Move Members',
        ])
    })

    it('shows every permission for a category, which holds both kinds of channels', () => {
        expect(channelPermissionOptions('text', 'category')).toHaveLength(CHANNEL_PERMISSION_OPTIONS.length)
        expect(channelPermissionOptions('voice', 'category')).toHaveLength(CHANNEL_PERMISSION_OPTIONS.length)
    })
})
