import { describe, expect, it } from 'vitest'
import { cleanReplyQuotePreview, messagePreviewText, replyPreviewText } from './replyPreview'

describe('reply preview helpers', () => {
  it('uses the body when replying to an existing reply message', () => {
    expect(messagePreviewText('> @alice: hello there\n\nactual response')).toBe('actual response')
  })

  it('does not recursively include nested reply quote prefixes', () => {
    expect(cleanReplyQuotePreview('> @alice: > @bob: hello there')).toBe('hello there')
  })

  it('normalizes whitespace and truncates long snippets', () => {
    const snippet = messagePreviewText('line one\nline two and some extra text', 12)
    expect(snippet).toBe('line one lin...')
  })

  it('shows formatted text without its markdown markers', () => {
    expect(messagePreviewText('**bold** *italic* `code` ~~gone~~ _soft_')).toBe('bold italic code gone soft')
    expect(cleanReplyQuotePreview('see **this** at https://example.com/a_b_c')).toBe('see this at https://example.com/a_b_c')
  })

  it('quotes messages in search, pins and reports as plain text', () => {
    expect(messagePreviewText('**bold** and ~~strike~~')).toBe('bold and strike')
    expect(messagePreviewText('before\n```ts\nconst a = 1\n```\nafter')).toBe('before const a = 1 after')
    expect(messagePreviewText('> @kai: **old**\n\nmy *answer*')).toBe('my answer')
    expect(messagePreviewText('a'.repeat(300), 200)).toBe(`${'a'.repeat(200)}...`)
  })

  it('names a GIF instead of showing its link', () => {
    expect(messagePreviewText('![gif](https://media.example.com/a_b/1.gif)')).toBe('GIF')
    expect(messagePreviewText('look ![GIF](https://media.example.com/1.gif) here')).toBe('look GIF here')
  })

  it('hides the marks of formatting that a shortened preview cut open', () => {
    expect(replyPreviewText('see **this long bo…')).toBe('see this long bo…')
    expect(replyPreviewText('run `npm inst…')).toBe('run npm inst…')
    expect(replyPreviewText('```ts\nconst a = 1\nconst…')).toBe('const a = 1 const…')
    expect(replyPreviewText('**done** and 2 * 3…')).toBe('done and 2 * 3…')
  })
})
