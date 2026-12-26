import { describe, expect, it } from 'vitest'
import type { DmChannel, DmLastMessage, MessageWithAuthor } from './api'
import { lastMessageLine, lastMessageTime, withEditedDmMessage, withNewDmMessage, withoutDmMessage } from './dmLastMessage'

const last = (over: Partial<DmLastMessage> = {}): DmLastMessage => ({ id: 'm1', author_id: 'kai', author: 'kai', preview: '', attachment_type: null, attachment_count: 0, ...over })
const channel = (id: string, over: Partial<DmChannel> = {}) => ({ id, peer_username: id, last_message_at: '2026-01-01T00:00:00Z', is_pinned: false, last_message: null, ...over }) as DmChannel
const message = (id: string, content: string, author = 'kai') => ({ id, content, attachments: [], author: { user_id: author, username: author }, created_at: '2026-01-02T00:00:00Z' }) as unknown as MessageWithAuthor

describe('the newest message in the conversation list', () => {
  it('is told in one line', () => {
    const line = (over: Partial<DmLastMessage>, group = false) => lastMessageLine({ is_group: group, last_message: last(over) }, 'me')
    expect(line({ preview: 'on **it**\nnow' })).toBe('on it now')
    expect(line({ preview: '😀😀' })).toBe('😀😀')
    expect(line({ preview: 'on it', author_id: 'me' })).toBe('You: on it')
    expect(line({ preview: 'on it' }, true)).toBe('kai: on it')
    expect(line({ attachment_type: 'image/png', attachment_count: 1 })).toBe('Sent a picture')
    expect(line({ attachment_type: 'image/png', attachment_count: 1, author_id: 'me' })).toBe('You sent a picture')
    expect(line({ attachment_type: 'application/pdf', attachment_count: 1 }, true)).toBe('kai sent a file')
    expect(line({ attachment_type: 'image/png', attachment_count: 3 }, true)).toBe('kai sent 3 files')
    expect(line({ preview: 'look', attachment_type: 'image/png', attachment_count: 1 })).toBe('look')
    expect(lastMessageLine({ last_message: null }, 'me')).toBeNull()
  })

  it('has a time as short as it can be told', () => {
    const now = new Date(2026, 11, 26, 12)
    expect(lastMessageTime(new Date(2026, 11, 26, 9, 5).toISOString(), now)).toBe('09:05 AM')
    expect(lastMessageTime(new Date(2026, 11, 22, 9).toISOString(), now)).toBe('Tue')
    expect(lastMessageTime(new Date(2026, 11, 18, 9).toISOString(), now)).toBe('Dec 18')
    expect(lastMessageTime(new Date(2025, 11, 18, 9).toISOString(), now)).toBe('Dec 2025')
    expect(lastMessageTime(null, now)).toBe('')
  })

  it('follows new, edited and deleted messages', () => {
    let channels = [channel('a'), channel('b')]
    channels = withNewDmMessage(channels, 'b', message('m2', 'hello'))
    expect(channels.map((entry) => entry.id)).toEqual(['b', 'a'])
    expect(channels[0].last_message?.preview).toBe('hello')
    // Only the message that is shown changes the row.
    expect(withEditedDmMessage(channels, message('m1', 'other'))).toBe(channels)
    expect(withEditedDmMessage(channels, message('m2', 'hello!'))[0].last_message?.preview).toBe('hello!')
    expect(withoutDmMessage(channels, 'm1')).toBe(channels)
    expect(withoutDmMessage(channels, 'm2')[0].last_message).toBeNull()
  })
})
