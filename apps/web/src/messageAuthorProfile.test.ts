import { describe, expect, it } from 'vitest'
import type { MemberInfo } from './api'
import { messageAuthorProfile } from './messageAuthorProfile'

const author = { user_id: 'u1', username: 'kai', role: '', avatar_url: null }
const member = (overrides: Partial<MemberInfo> = {}): MemberInfo => ({
    user_id: 'u1', username: 'kai', avatar_url: null, role: 'member', status: 'online', role_color: '#ff0000',
    about_me: 'Hi', account_created_at: '2025-01-01T00:00:00Z', server_joined_at: '2025-02-01T00:00:00Z',
    ...overrides,
})

describe('messageAuthorProfile', () => {
    it('keeps the message author when the member is unknown (DMs, members who left)', () => {
        expect(messageAuthorProfile(author, undefined, undefined)).toEqual(author)
    })

    it('fills about me, dates, role and live status from the server member', () => {
        expect(messageAuthorProfile(author, member({ status: 'dnd' }), undefined)).toMatchObject({
            status: 'dnd', about_me: 'Hi', account_created_at: '2025-01-01T00:00:00Z',
            server_joined_at: '2025-02-01T00:00:00Z', role_color: '#ff0000',
        })
    })

    it('prefers refreshed details but keeps the live status from presence updates', () => {
        const refreshed = member({ about_me: 'Updated', status: 'offline' })
        expect(messageAuthorProfile(author, member({ status: 'dnd' }), refreshed)).toMatchObject({ about_me: 'Updated', status: 'dnd' })
        expect(messageAuthorProfile(author, undefined, refreshed)).toMatchObject({ about_me: 'Updated', status: 'offline' })
    })
})
