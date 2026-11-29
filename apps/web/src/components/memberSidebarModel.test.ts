import { describe, expect, it } from 'vitest'
import type { MemberInfo } from '../api'
import { withLiveMemberState } from './memberSidebarModel'

const member = (overrides: Partial<MemberInfo>): MemberInfo => ({
    user_id: 'u1', username: 'kai', avatar_url: null, role: 'member', status: 'online', role_color: null, ...overrides,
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
