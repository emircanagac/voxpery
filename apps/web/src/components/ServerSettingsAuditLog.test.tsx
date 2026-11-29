import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AuditLogEntry } from '../api'
import ServerSettingsAuditLog from './ServerSettingsAuditLog'

const moveEntry: AuditLogEntry = {
    id: 'audit-1',
    at: '2026-08-30T10:00:00.000Z',
    actor_id: 'moderator-1',
    server_id: 'server-1',
    action: 'voice_member_move',
    resource_type: 'member',
    resource_id: 'member-1',
    channel_id: 'voice-2',
    reason: 'Moved after a moderation warning',
    details: {
        source_channel_name: 'General',
        destination_channel_name: 'Support',
    },
    actor_username: 'moderator',
    resource_username: 'member',
    channel_name: 'Support',
}

describe('ServerSettingsAuditLog', () => {
    it('explains category renames and raid signals instead of raw action keys', () => {
        render(<ServerSettingsAuditLog
            entries={[
                { ...moveEntry, id: 'category', action: 'category_rename', resource_username: null, resource_id: null, channel_name: null, details: { old_name: 'Old', new_name: 'New' } },
                { ...moveEntry, id: 'raid', action: 'raid_message_burst', details: { message_count: 12, window_seconds: 10 } },
                { ...moveEntry, id: 'future', action: 'future_moderation_event' },
            ]}
            memberUsernameById={new Map()} actionFilter="" onActionFilterChange={vi.fn()}
            hasMore={false} loadingMore={false} onLoadMore={vi.fn()}
        />)
        expect(screen.getByText('Renamed category')).toBeVisible()
        expect(screen.getByText('Old to New')).toBeVisible()
        expect(screen.getByText('Message burst detected')).toBeVisible()
        expect(screen.getByText('12 messages in 10 seconds · in Support')).toBeVisible()
        expect(screen.getByText('Future moderation event')).toBeVisible()
        expect(screen.queryByText('category_rename')).not.toBeInTheDocument()
    })
    it('explains structured voice moderation context and reason', () => {
        render(
            <ServerSettingsAuditLog
                entries={[moveEntry]}
                memberUsernameById={new Map()}
                actionFilter=""
                onActionFilterChange={vi.fn()}
                hasMore={false}
                loadingMore={false}
                onLoadMore={vi.fn()}
            />,
        )

        expect(screen.getByText('moderator')).toBeVisible()
        expect(screen.getByText('Moved')).toBeVisible()
        expect(screen.getByText('member')).toBeVisible()
        expect(screen.getByText('from General to Support')).toBeVisible()
        expect(screen.getByText('Moved after a moderation warning')).toBeVisible()
    })

    it('explains role, permission override and reorder changes', () => {
        const base = { ...moveEntry, resource_username: null, channel_name: null, reason: null }
        render(<ServerSettingsAuditLog
            entries={[
                { ...base, id: 'role-new', action: 'role_create', resource_type: 'role', details: { name: 'Helpers', permissions: ['MANAGE_PINS'] } },
                {
                    ...base,
                    id: 'role-edit',
                    action: 'role_update',
                    resource_type: 'role',
                    details: { name: 'Mods', old_name: 'Helpers', new_name: 'Mods', permissions: { added: ['BAN_MEMBERS', 'MANAGE_SERVER'], removed: ['MANAGE_PINS'] } },
                },
                { ...base, id: 'role-gone', action: 'role_delete', resource_type: 'role', details: { name: 'Old crew' } },
                {
                    ...base,
                    id: 'override',
                    action: 'channel_override_update',
                    resource_type: 'channel',
                    details: { role_name: 'Everyone', channel_name: 'announcements', allow: [], deny: ['SEND_MESSAGES'] },
                },
                { ...base, id: 'cat-override', action: 'category_override_delete', resource_type: 'category', details: { role_name: 'Guests', category: 'Voice' } },
                { ...base, id: 'reorder', action: 'channel_reorder', resource_type: 'server', details: { channels: [{ name: 'a' }, { name: 'b' }] } },
            ]}
            memberUsernameById={new Map()} actionFilter="" onActionFilterChange={vi.fn()}
            hasMore={false} loadingMore={false} onLoadMore={vi.fn()}
        />)
        expect(screen.getByText('Created role')).toBeVisible()
        expect(screen.getByText('Helpers')).toBeVisible()
        expect(screen.getByText('Manage pins')).toBeVisible()
        expect(screen.getByText('Edited role')).toBeVisible()
        expect(screen.getByText('renamed from Helpers · granted Ban members, Full admin · revoked Manage pins')).toBeVisible()
        expect(screen.getByText('Deleted role')).toBeVisible()
        expect(screen.getByText('Changed permissions for')).toBeVisible()
        expect(screen.getByText('in #announcements · denied: Send messages')).toBeVisible()
        expect(screen.getByText('Removed permission override for')).toBeVisible()
        expect(screen.getByText('in Voice')).toBeVisible()
        expect(screen.getByText('2 channels moved')).toBeVisible()
        expect(screen.getByRole('option', { name: 'Roles: edit' })).toBeInTheDocument()
    })

    it('says what a channel edit changed, also for entries written before v0.8.0', () => {
        const base = { ...moveEntry, resource_type: 'channel', resource_username: null, channel_name: null, reason: null }
        render(<ServerSettingsAuditLog
            entries={[
                { ...base, id: 'desc', action: 'channel_update', details: { changes: ['description'], old_name: 'general', new_name: 'general', old_description: null, new_description: 'Hi' } },
                { ...base, id: 'move', action: 'channel_update', details: { changes: ['category'], old_name: 'clips', new_name: 'clips', old_category: null, new_category: 'Media' } },
                { ...base, id: 'both', action: 'channel_update', details: { changes: ['name', 'description'], old_name: 'chat', new_name: 'lobby', old_description: null, new_description: 'Hi' } },
                { ...base, id: 'rename', action: 'channel_update', details: { changes: ['name'], old_name: 'old', new_name: 'new' } },
                { ...base, id: 'legacy', action: 'channel_rename', details: { old_name: 'rules', new_name: 'rules', old_description: 'a', new_description: 'b', old_category: 'Info', new_category: 'Info' } },
            ]}
            memberUsernameById={new Map()} actionFilter="" onActionFilterChange={vi.fn()}
            hasMore={false} loadingMore={false} onLoadMore={vi.fn()}
        />)
        expect(screen.getByText('#general')).toBeVisible()
        expect(screen.getAllByText('description changed')).toHaveLength(2)
        expect(screen.getByText('Moved channel')).toBeVisible()
        expect(screen.getByText('to Media')).toBeVisible()
        expect(screen.getByText('#lobby')).toBeVisible()
        expect(screen.getByText('renamed from #chat · description changed')).toBeVisible()
        expect(screen.getByText('Renamed channel')).toBeVisible()
        expect(screen.getByText('#old to #new')).toBeVisible()
        expect(screen.getByText('#rules')).toBeVisible()
        expect(screen.queryByText('#rules to #rules')).not.toBeInTheDocument()
        expect(screen.queryByText('#general to #general')).not.toBeInTheDocument()
    })

    it('offers every action the server writes in the filter', () => {
        render(<ServerSettingsAuditLog
            entries={[]} memberUsernameById={new Map()} actionFilter="" onActionFilterChange={vi.fn()}
            hasMore={false} loadingMore={false} onLoadMore={vi.fn()}
        />)
        for (const name of [
            'Members: ban', 'Members: unban', 'Members: kick', 'Members: timeout', 'Channels: create',
            'Channels: edit', 'Channels: delete', 'Messages: edit', 'Messages: pin', 'Reports: resolve',
            'Server: settings', 'Server: reset invite link', 'AutoMod: create rule', 'Server: add rule',
        ]) {
            expect(screen.getByRole('option', { name })).toBeInTheDocument()
        }
        const values = screen.getAllByRole('option').map((option) => (option as HTMLOptionElement).value)
        expect(new Set(values).size).toBe(values.length)
        expect(values).toContain('channel_update')
        expect(values).not.toContain('channel_rename')
    })

    it('reports filter changes and requests the next server page', () => {
        const onActionFilterChange = vi.fn()
        const onLoadMore = vi.fn()
        render(
            <ServerSettingsAuditLog
                entries={[moveEntry]}
                memberUsernameById={new Map()}
                actionFilter=""
                onActionFilterChange={onActionFilterChange}
                hasMore
                loadingMore={false}
                onLoadMore={onLoadMore}
            />,
        )

        fireEvent.change(screen.getByLabelText('Filter audit log by action'), {
            target: { value: 'voice_member_disconnect' },
        })
        expect(onActionFilterChange).toHaveBeenCalledWith('voice_member_disconnect')

        fireEvent.click(screen.getByRole('button', { name: 'Load older entries' }))
        expect(onLoadMore).toHaveBeenCalledTimes(1)
    })
})
