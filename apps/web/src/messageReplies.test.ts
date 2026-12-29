import { describe, expect, it } from 'vitest'
import type { MessageWithAuthor } from './api'
import { replyAfterChange, replySummary, replyTo, withoutMessage, withUpdatedMessage } from './messageReplies'

const message = (id: string, content: string, extra: Partial<MessageWithAuthor> = {}): MessageWithAuthor => ({
  id,
  channel_id: 'c1',
  content,
  created_at: '2026-12-24T10:00:00Z',
  author: { user_id: 'alice', username: 'alice' },
  ...extra,
})

describe('replies', () => {
  it('shows the own text of the answered message, shortened like on the server', () => {
    expect(replyTo(message('m1', '> @bob: old\n\nthe **question**'))).toEqual({
      id: 'm1', author: { user_id: 'alice', username: 'alice' }, preview: 'the **question**', has_attachments: false, deleted: false,
    })
    const long = replyTo(message('m1', '😀'.repeat(200))).preview
    expect(Array.from(long)).toHaveLength(120)
    expect(long.endsWith('😀…')).toBe(true)
  })

  it('names what a reply answers when there is no text to show', () => {
    expect(replySummary(replyTo(message('m1', '', { attachments: [{ url: '/a.png' } as never] })))).toBe('Attachment')
    expect(replySummary({ id: null, author: null, preview: '', has_attachments: false, deleted: true })).toBe('Deleted message')
  })

  it('keeps the reply being written on the answered message, and ends it when that is deleted', () => {
    const question = message('m1', 'question')
    const target = { ...replyTo(question), author: question.author }
    expect(replyAfterChange(target, 'm2')).toBe(target)
    expect(replyAfterChange(target, 'm1', message('m1', 'better question'))).toMatchObject({ id: 'm1', preview: 'better question' })
    expect(replyAfterChange(target, 'm1')).toBeNull()
    expect(replyAfterChange(null, 'm1')).toBeNull()
  })

  it('follows edits and deletion of the answered message', () => {
    const question = message('m1', 'question')
    const messages = [question, message('m2', 'answer', { reply_to: replyTo(question) }), message('m3', 'other')]
    const edited = withUpdatedMessage(messages, message('m1', 'better question'), 'alice', 'bob')
    expect(edited.map((m) => m.content)).toEqual(['better question', 'answer', 'other'])
    expect(edited[1].reply_to?.preview).toBe('better question')

    const left = withoutMessage(edited, 'm1')
    expect(left.map((m) => m.id)).toEqual(['m2', 'm3'])
    expect(left[0].reply_to).toEqual({ id: null, author: null, preview: '', has_attachments: false, deleted: true })
    expect(left[1]).toBe(edited[2])
  })
})
