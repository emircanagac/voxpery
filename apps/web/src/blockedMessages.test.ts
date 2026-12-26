import { describe, expect, it } from 'vitest'
import { foldedAuthors, foldedRows } from './blockedMessages'
import type { UiMessage } from './components/chatMessageLayout'

const message = (id: string, author: string) => ({ id, author: { user_id: author, username: author } }) as UiMessage
const messages = [message('1', 'ada'), message('2', 'ben'), message('3', 'cem'), message('4', 'ada'), message('5', 'ben'), message('6', 'ben')]
const blocked = new Set(['ben', 'cem'])

describe('messages of blocked people', () => {
  it('stand folded in servers and groups, not in the conversation with them', () => {
    expect(foldedAuthors(blocked, { isDm: false, isGroupDm: false })).toBe(blocked)
    expect(foldedAuthors(blocked, { isDm: true, isGroupDm: true })).toBe(blocked)
    expect(foldedAuthors(blocked, { isDm: true, isGroupDm: false }).size).toBe(0)
  })

  it('share one line while they follow each other and no divider stands between them', () => {
    const rows = foldedRows(messages, blocked, new Set(), (index) => index === 5)
    expect([...rows]).toEqual([
      ['2', { count: 2, shown: false }],
      ['3', { count: null, shown: false }],
      ['5', { count: 1, shown: false }],
      ['6', { count: 1, shown: false }],
    ])
  })

  it('open together, one that arrives later included', () => {
    const rows = foldedRows(messages, blocked, new Set(['5']), () => false)
    expect(rows.get('6')).toEqual({ count: null, shown: true })
    expect(rows.get('2')?.shown).toBe(false)
  })
})
