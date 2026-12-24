import { describe, expect, it } from 'vitest'
import { countMessageCharacters, truncateMessage } from './messageLength'

describe('message length', () => {
  it('counts Unicode code points and preserves whole emoji when truncating', () => {
    expect(countMessageCharacters('a😀ğ')).toBe(3)
    expect(truncateMessage('a😀ğ', 2)).toBe('a😀')
  })
})
