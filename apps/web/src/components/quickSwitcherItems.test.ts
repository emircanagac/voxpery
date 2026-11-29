import { describe, expect, it } from 'vitest'
import { channelSwitcherItem } from './quickSwitcherItems'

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
