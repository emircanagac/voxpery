import { describe, expect, it } from 'vitest'
import { rememberProfileUpdate, withAuthorsFrom, withCurrentAuthors, withRoleColors, withUpdatedAuthor } from './messageAuthors'
import type { Message } from './types'

function message(id: string, userId: string, avatarUrl?: string): Message {
  return {
    id,
    channel_id: 'channel-1',
    content: id,
    created_at: '2026-10-12T10:00:00.000Z',
    attachments: [{ id: `${id}-file`, url: `/uploads/${id}.png` } as never],
    author: { user_id: userId, username: userId, avatar_url: avatarUrl },
  }
}

describe('withUpdatedAuthor', () => {
  it('updates only that user\'s author details and keeps attachments', () => {
    const messages = [message('m1', 'alice', '/a/old.png'), message('m2', 'bob', '/b.png')]
    const next = withUpdatedAuthor(messages, { id: 'alice', username: 'alice2', avatar_url: '/a/new.png' })
    expect(next[0].author).toEqual({ user_id: 'alice', username: 'alice2', avatar_url: '/a/new.png' })
    expect(next[0].attachments).toBe(messages[0].attachments)
    expect(next[1]).toBe(messages[1])
  })

  it('updates the name in the replies to that user', () => {
    const reply = (userId: string) => ({ id: 'm0', author: { user_id: userId, username: userId }, preview: 'hi', has_attachments: false, deleted: false })
    const messages = [{ ...message('m1', 'bob'), reply_to: reply('alice') }, { ...message('m2', 'bob'), reply_to: reply('carol') }]
    const next = withUpdatedAuthor(messages, { id: 'alice', username: 'alice2' })
    expect(next[0].reply_to).toEqual({ ...reply('alice'), author: { user_id: 'alice', username: 'alice2' } })
    expect(next[0].author.username).toBe('bob')
    expect(next[1]).toBe(messages[1])
    expect(withAuthorsFrom(messages, [{ ...message('m3', 'alice'), author: { user_id: 'alice', username: 'alice3' } }])[0].reply_to?.author?.username).toBe('alice3')
  })

  it('clears the avatar when the photo is removed', () => {
    const [updated] = withUpdatedAuthor([message('m1', 'alice', '/a/old.png')], { id: 'alice', avatar_url: null })
    expect(updated.author.avatar_url).toBeUndefined()
    expect(updated.author.username).toBe('alice')
  })

  it('returns the same array when nothing changes', () => {
    const messages = [message('m1', 'alice', '/a.png')]
    expect(withUpdatedAuthor(messages, { id: 'bob', avatar_url: '/b.png' })).toBe(messages)
    expect(withUpdatedAuthor(messages, { id: 'alice', username: 'alice', avatar_url: '/a.png' })).toBe(messages)
  })
})

describe('withAuthorsFrom', () => {
  it('gives cached history the author details from a fresh page', () => {
    const cached = [message('old', 'alice', '/a/old.png'), message('other', 'carol', '/c.png')]
    const fresh = [message('new', 'alice', '/a/new.png')]
    const next = withAuthorsFrom(cached, fresh)
    expect(next[0].author.avatar_url).toBe('/a/new.png')
    expect(next[1]).toBe(cached[1])
    expect(withAuthorsFrom(cached, [])).toBe(cached)
  })
})

describe('withRoleColors', () => {
  it('follows the members and keeps the color of authors who left', () => {
    const red = { ...message('m1', 'alice', '/a.png') }
    red.author = { ...red.author, role_color: '#ff0000' }
    const gone = { ...message('m2', 'zed', '/z.png') }
    gone.author = { ...gone.author, role_color: '#00ff00' }
    const messages = [red, gone]
    const next = withRoleColors(messages, [{ user_id: 'alice', role_color: '#0000ff' }])
    expect(next.map((m) => m.author.role_color)).toEqual(['#0000ff', '#00ff00'])
    expect(withRoleColors(messages, [{ user_id: 'alice', role_color: null }])[0].author.role_color).toBeNull()
    expect(withRoleColors(next, [{ user_id: 'alice', role_color: '#0000ff' }])).toBe(next)
  })
})

describe('withCurrentAuthors', () => {
  it('applies a profile change that arrives while the page is loading', async () => {
    let respond: (messages: Message[]) => void = () => {}
    const page = withCurrentAuthors(() => new Promise<Message[]>((resolve) => { respond = resolve }))
    rememberProfileUpdate({ id: 'carol', username: 'carol', avatar_url: '/c/new.png' })
    rememberProfileUpdate({ id: 'carol', username: 'carol', avatar_url: null })
    respond([message('m1', 'carol', '/c/old.png'), message('m2', 'dave', '/d.png')])
    const [first, second] = await page
    expect(first.author.avatar_url).toBeUndefined()
    expect(second.author.avatar_url).toBe('/d.png')
  })

  it('leaves a page alone when the change came before it was requested', async () => {
    rememberProfileUpdate({ id: 'erin', username: 'erin', avatar_url: '/e/new.png' })
    const fresh = [message('m1', 'erin', '/e/newer.png')]
    expect(await withCurrentAuthors(async () => fresh)).toBe(fresh)
  })
})
