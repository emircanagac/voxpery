import { describe, expect, it } from 'vitest'
import { countMessageCharacters, truncateMessage, hasVisibleText } from './messageLength'

describe('message length', () => {
  it('counts Unicode code points and preserves whole emoji when truncating', () => {
    expect(countMessageCharacters('a😀ğ')).toBe(3)
    expect(truncateMessage('a😀ğ', 2)).toBe('a😀')
  })
})

describe('hasVisibleText', () => {
  it.each(['', '  \n', '\u200b', '\u200d\ufe0f', '\u2800'])('finds nothing to show in %j', (text) => {
    expect(hasVisibleText(text)).toBe(false)
  })

  it.each(['a', '\u200ba', '👨‍👩‍👧', '❤️', 'ğ'])('finds something to show in %j', (text) => {
    expect(hasVisibleText(text)).toBe(true)
  })
})
