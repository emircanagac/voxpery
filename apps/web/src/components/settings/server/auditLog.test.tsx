import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AuditLogEntry } from '../../../api'
import { AUDIT_ACTIONS, auditText, groupAuditEntries } from './auditLog'

const entry = (action: string, details: AuditLogEntry['details'] = null, rest: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: action, at: '2026-08-30T10:00:00.000Z', actor_id: 'moderator-1', server_id: 'server-1', action, resource_type: 'x', resource_id: null,
  channel_id: null, reason: null, details, actor_username: 'nova', resource_username: null, channel_name: null, ...rest,
})
/** The sentence and the note under it, as they are read. */
const read = (item: AuditLogEntry, target: string | null = null) => {
  const { sentence, note } = auditText(item, 'nova', target)
  const { container, unmount } = render(<p>{sentence}</p>)
  const text = container.textContent
  unmount()
  return [text, note]
}

describe('auditText', () => {
  it('says who did what to whom', () => {
    expect(read(entry('member_ban'), 'troll')).toEqual(['nova banned troll', null])
    expect(read(entry('member_timeout_create', { duration_minutes: 60 }), 'troll')).toEqual(['nova timed out troll for 1 hour', null])
    expect(read(entry('member_timeout_create', { duration_minutes: 45 }), 'troll')).toEqual(['nova timed out troll for 45 minutes', null])
    expect(read(entry('voice_member_move', { source_channel_name: 'General', destination_channel_name: 'Support' }), 'mira'))
      .toEqual(['nova moved mira from General to Support', null])
    expect(read(entry('message_pin', null, { channel_name: 'plans' }))).toEqual(['nova pinned a message in #plans', null])
    expect(read(entry('bot_token_reset', { name: 'helper' }))).toEqual(['nova reset the token of the bot helper', null])
    expect(read(entry('member_kick'), null)).toEqual(['nova kicked Unknown User', null])
  })

  it('explains category renames, raid signals and actions it does not know', () => {
    expect(read(entry('category_rename', { old_name: 'Old', new_name: 'New' }))).toEqual(['nova renamed the category Old to New', null])
    expect(read(entry('raid_message_burst', { message_count: 12, window_seconds: 10 }, { channel_name: 'Support' })))
      .toEqual(['Message burst detected', '12 messages in 10 seconds · in #Support'])
    expect(read(entry('future_moderation_event'))).toEqual(['nova · Future moderation event', null])
  })

  it('explains role, permission override and reorder changes', () => {
    expect(read(entry('role_create', { name: 'Helpers', permissions: ['MANAGE_PINS'] }))).toEqual(['nova created the role Helpers', 'Manage pins'])
    expect(read(entry('role_update', {
      name: 'Mods', old_name: 'Helpers', new_name: 'Mods', permissions: { added: ['BAN_MEMBERS', 'MANAGE_SERVER'], removed: ['MANAGE_PINS'] },
    }))).toEqual(['nova edited the role Mods', 'renamed from Helpers · granted Ban members, Full admin · revoked Manage pins'])
    expect(read(entry('channel_override_update', { role_name: 'Everyone', channel_name: 'news', allow: [], deny: ['SEND_MESSAGES'] })))
      .toEqual(['nova changed the permissions of Everyone in #news', 'denied: Send messages'])
    expect(read(entry('category_override_delete', { role_name: 'Guests', category: 'Voice' })))
      .toEqual(['nova removed the special permissions of Guests in Voice', null])
    expect(read(entry('channel_reorder', { channels: [{ name: 'a' }, { name: 'b' }] }))).toEqual(['nova reordered the channels', '2 channels moved'])
  })

  it('says what a channel edit changed, also for entries written before v0.8.0', () => {
    const edit = (details: AuditLogEntry['details'], action = 'channel_update') => read(entry(action, details))
    expect(edit({ changes: ['description'], old_name: 'general', new_name: 'general', old_description: null, new_description: 'Hi' }))
      .toEqual(['nova edited #general', 'description changed'])
    expect(edit({ changes: ['category'], old_name: 'clips', new_name: 'clips', old_category: null, new_category: 'Media' }))
      .toEqual(['nova moved #clips to Media', null])
    expect(edit({ changes: ['name', 'description'], old_name: 'chat', new_name: 'lobby', old_description: null, new_description: 'Hi' }))
      .toEqual(['nova edited #lobby', 'renamed from #chat · description changed'])
    expect(edit({ changes: ['name'], old_name: 'old', new_name: 'new' })).toEqual(['nova renamed #old to #new', null])
    expect(edit({ old_name: 'rules', new_name: 'rules', old_description: 'a', new_description: 'b', old_category: 'Info', new_category: 'Info' }, 'channel_rename'))
      .toEqual(['nova edited #rules', 'description changed'])
  })
})

describe('AUDIT_ACTIONS', () => {
  it('lists every action once', () => {
    const values = AUDIT_ACTIONS.map((action) => action.value)
    expect(new Set(values).size).toBe(values.length)
    expect(values).toContain('channel_update')
    expect(values).not.toContain('channel_rename')
    expect(AUDIT_ACTIONS.every((action) => action.label.length > 0)).toBe(true)
  })
})

describe('groupAuditEntries', () => {
  it('folds a run of the same action by one person, and never across two days', () => {
    const at = (id: string, action: string, time: Date, actor_id = 'a') => entry(action, null, { id, at: time.toISOString(), actor_id })
    const days = groupAuditEntries([
      at('1', 'server_rule_create', new Date(2026, 7, 30, 12)),
      at('2', 'server_rule_create', new Date(2026, 7, 30, 11)),
      at('3', 'server_rule_create', new Date(2026, 7, 30, 10), 'b'),
      at('4', 'server_rule_create', new Date(2026, 7, 29, 23), 'b'),
      at('5', 'member_ban', new Date(2026, 7, 29, 22), 'b'),
    ])
    expect(days.map((day) => day.groups.map((group) => group.map((item) => item.id)))).toEqual([[['1', '2'], ['3']], [['4'], ['5']]])
  })
})
