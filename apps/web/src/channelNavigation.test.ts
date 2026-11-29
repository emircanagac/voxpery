import { describe, expect, it } from 'vitest'
import type { Channel } from './types'
import { adjacentId, sidebarTextChannelIds } from './channelNavigation'

const channel = (id: string, category: string, position: number, channel_type: 'text' | 'voice' = 'text') =>
    ({ id, name: id, server_id: 's', category, position, channel_type }) as Channel

describe('channel navigation', () => {
    it('lists the text channels in sidebar order, skipping voice channels', () => {
        const channels = [
            channel('lounge', 'VOICE', 0, 'voice'),
            channel('clips', 'MEDIA', 1),
            channel('general', 'GENERAL', 1),
            channel('rules', 'GENERAL', 0),
            channel('talk', 'GENERAL', 2, 'voice'),
        ]
        expect(sidebarTextChannelIds(channels, ['GENERAL', 'MEDIA', 'VOICE'])).toEqual(['rules', 'general', 'clips'])
    })

    it('steps to the next and previous channel, going round the ends', () => {
        const ids = ['a', 'b', 'c']
        expect(adjacentId(ids, 'a', 1)).toBe('b')
        expect(adjacentId(ids, 'c', 1)).toBe('a')
        expect(adjacentId(ids, 'a', -1)).toBe('c')
        expect(adjacentId(ids, null, 1)).toBe('a')
        expect(adjacentId(['a'], 'a', 1)).toBeNull()
    })

    it('finds the next unread channel in either direction', () => {
        const ids = ['a', 'b', 'c', 'd']
        const unread = new Set(['d', 'b'])
        expect(adjacentId(ids, 'a', 1, (id) => unread.has(id))).toBe('b')
        expect(adjacentId(ids, 'b', 1, (id) => unread.has(id))).toBe('d')
        expect(adjacentId(ids, 'a', -1, (id) => unread.has(id))).toBe('d')
        expect(adjacentId(ids, 'a', 1, () => false)).toBeNull()
    })
})
