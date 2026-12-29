import { describe, expect, it } from 'vitest'
import { parseReplyContent } from './chatMessageLayout'

describe('replies written with their quote in the text', () => {
  it('names a quoted GIF, also when the quote ends inside its link', () => {
    expect(parseReplyContent('> @ada: ![gif](https://media.example.com/1.gif)\n\nnice')?.replyQuote).toBe('GIF')
    expect(parseReplyContent('> @ada: look ![sticker](https://media.example.com/long-na…\n\nnice')?.replyQuote).toBe('look Sticker')
  })
})
