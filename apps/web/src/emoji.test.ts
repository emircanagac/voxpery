import { describe, expect, it } from 'vitest'
import { dedupeEmojiOptions, EMOJI_REACTION_OPTIONS } from './emoji'

describe('quick reactions', () => {
  it('lists each emoji once, shown before the full list has loaded', () => {
    expect(EMOJI_REACTION_OPTIONS.length).toBeGreaterThan(0)
    expect(dedupeEmojiOptions(EMOJI_REACTION_OPTIONS)).toHaveLength(EMOJI_REACTION_OPTIONS.length)
  })
})
