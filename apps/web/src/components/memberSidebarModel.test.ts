import { describe, expect, it } from 'vitest'
import type { MemberInfo } from '../api'
import { groupMembersForSidebar, withLiveMemberState, withOwnStatus } from './memberSidebarModel'

const member = (overrides: Partial<MemberInfo>): MemberInfo => ({
    user_id: 'u1', username: 'kai', avatar_url: null, role: 'member', status: 'online', role_color: null, ...overrides,
})

describe('without a realtime connection', () => {
    it('shows the viewer with their own status and calls nobody offline', () => {
        const rows = withOwnStatus([member({ user_id: 'me', status: 'offline' }), member({ user_id: 'u2', username: 'luna', status: 'offline' })], { id: 'me', status: 'dnd' })
        expect(groupMembersForSidebar(rows, null, true).map((group) => [group.label, group.members.map((entry) => entry.user_id)]))
            .toEqual([['Online', ['me']], ['Status unknown', ['u2']]])
    })

    it('shows an invisible viewer as others see them', () => {
        expect(withOwnStatus([member({ user_id: 'me' })], { id: 'me', status: 'invisible' })[0].status).toBe('offline')
    })
})

describe('withLiveMemberState', () => {
    it('lays a new timeout and server mute over the channel rows', () => {
        const rows = [member({ user_id: 'u1' }), member({ user_id: 'u2', username: 'luna' })]
        const live = [
            member({ user_id: 'u1', timed_out_until: '2030-01-01T00:00:00Z', voice_server_muted: true, status: 'dnd' }),
            member({ user_id: 'u2', username: 'luna' }),
        ]
        const [kai, luna] = withLiveMemberState(rows, live)
        expect(kai).toMatchObject({ timed_out_until: '2030-01-01T00:00:00Z', voice_server_muted: true, status: 'dnd' })
        expect(luna).toMatchObject({ timed_out_until: null, username: 'luna' })
    })

    it('clears a removed timeout and keeps rows the server list does not know', () => {
        const rows = [member({ user_id: 'u1', timed_out_until: '2030-01-01T00:00:00Z' }), member({ user_id: 'u3' })]
        const [kai, other] = withLiveMemberState(rows, [member({ user_id: 'u1', timed_out_until: null })])
        expect(kai.timed_out_until).toBeNull()
        expect(other).toBe(rows[1])
    })

    it('keeps the channel rows as they are before the server list loads', () => {
        const rows = [member({ user_id: 'u1' })]
        expect(withLiveMemberState(rows, [])).toBe(rows)
    })
})

describe('groupMembersForSidebar', () => {
    const people = [
        member({ user_id: 'owner', username: 'zed', status: 'online' }),
        member({ user_id: 'm1', username: 'mia', status: 'online', roles: ['Moderator', 'Gamer'], highest_role_position: 1 }),
        member({ user_id: 'm2', username: 'ali', status: 'dnd', roles: ['Moderator'], highest_role_position: 1 }),
        member({ user_id: 'g1', username: 'gus', status: 'online', roles: ['Gamer'], highest_role_position: 2 }),
        member({ user_id: 'p1', username: 'pia', status: 'online', roles: [] }),
        member({ user_id: 'o1', username: 'oli', status: 'offline', roles: ['Moderator'], highest_role_position: 1 }),
        member({ user_id: 'o2', username: 'bea', status: 'offline' }),
    ]

    it('orders owner, roles by rank, members without a role, then everyone offline', () => {
        const groups = groupMembersForSidebar(people, 'owner')
        expect(groups.map((group) => [group.label, group.members.map((entry) => entry.username)])).toEqual([
            ['Owner', ['zed']],
            ['Moderator', ['ali', 'mia']],
            ['Gamer', ['gus']],
            ['Online', ['pia']],
            ['Offline', ['bea', 'oli']],
        ])
    })

    it('keeps offline members in one section whatever their role, the owner first', () => {
        const offlineOwner = people.map((entry) => entry.user_id === 'owner' ? { ...entry, status: 'offline' } : entry)
        const groups = groupMembersForSidebar(offlineOwner, 'owner')
        expect(groups[0].label).toBe('Moderator')
        expect(groups.at(-1)).toMatchObject({ label: 'Offline' })
        expect(groups.at(-1)!.members.map((entry) => entry.username)).toEqual(['zed', 'bea', 'oli'])
        expect(groups.filter((group) => group.label === 'Offline')).toHaveLength(1)
    })

    it('leaves out empty sections', () => {
        expect(groupMembersForSidebar([member({ user_id: 'x', status: 'offline' })], 'owner').map((group) => group.label)).toEqual(['Offline'])
    })
})
