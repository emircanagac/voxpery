import { describe, expect, it } from 'vitest'
import type { DmChannel, Friend } from '../api'
import { channelSwitcherItem, peopleSwitcherItems } from './quickSwitcherItems'

describe('channelSwitcherItem', () => {
    it('labels a text channel with its bare name, since its icon is the #', () => {
        const item = channelSwitcherItem({ id: 'c1', name: 'general', channel_type: 'text' }, 'Guild')
        expect(item.label).toBe('general')
        expect(item.label.startsWith('#')).toBe(false)
        expect(item).toMatchObject({ id: 'channel:c1', kind: 'channel', channelType: 'text', subtitle: 'Guild' })
    })

    it('keeps voice channels findable by the word voice', () => {
        const item = channelSwitcherItem({ id: 'v1', name: 'Lounge', channel_type: 'voice' }, 'Guild')
        expect(item.label).toBe('Lounge')
        expect(item.searchText).toContain('voice')
    })
})

describe('peopleSwitcherItems', () => {
    const dm = (id: string, peerId: string, name: string, extra: Partial<DmChannel> = {}): DmChannel => ({
        id, peer_id: peerId, peer_username: name, peer_avatar_url: null, peer_status: 'online',
        last_message_at: null, unread_count: 0, pinned_at: null, is_pinned: false, ...extra,
    })
    const friend = (id: string, name: string, status = 'online'): Friend => ({ id, username: name, avatar_url: null, status })

    it('lists each person once, conversations first, then friends without one', () => {
        const items = peopleSwitcherItems(
            [dm('d1', 'kaan', 'Kaan'), dm('g1', 'nil', 'Raid team', { is_group: true, members: [] })],
            [friend('katre', 'Katre', 'offline'), friend('kaan', 'Kaan'), friend('nil', 'Nil')],
        )
        expect(items.map((item) => item.id)).toEqual(['dm:d1', 'dm:g1', 'friend:nil', 'friend:katre'])
        expect(items[0]).toMatchObject({ kind: 'dm', subtitle: 'Online', person: { status: 'online' } })
        expect(items[1]).toMatchObject({ kind: 'dm', subtitle: '0 members', person: undefined })
        expect(items[3]).toMatchObject({ kind: 'friend', subtitle: 'Offline · no open chat' })
    })
})
