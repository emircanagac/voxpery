import { beforeEach, describe, expect, it } from 'vitest'
import type { GifOption } from './emoji'
import {
  getFavoriteGifs,
  getLastExpressionMode,
  setLastExpressionMode,
  getRecentEmojis,
  getRecentGifs,
  recordRecentEmoji,
  recordRecentGif,
  toggleFavoriteGif,
} from './expressionPreferences'

const gif = (id: string): GifOption => ({
  id,
  label: `GIF ${id}`,
  url: `https://media.giphy.com/media/${id}/giphy.gif`,
  previewUrl: `https://media.giphy.com/media/${id}/200w.gif`,
  keywords: ['test'],
})

describe('expression preferences', () => {
  beforeEach(() => localStorage.clear())

  it('remembers only valid expression tabs', () => {
    expect(getLastExpressionMode()).toBe('emoji')
    setLastExpressionMode('gif')
    expect(getLastExpressionMode()).toBe('gif')
    // The sticker tab was removed in 0.9.0; a device that last used it opens on emoji.
    for (const stored of ['sticker', 'unknown']) {
      localStorage.setItem('voxpery-expression-picker-mode-v1', stored)
      expect(getLastExpressionMode()).toBe('emoji')
    }
  })

  it('keeps recent expressions unique and newest first', () => {
    recordRecentEmoji('😀')
    recordRecentEmoji('🔥')
    recordRecentEmoji('😀')
    recordRecentGif(gif('one'))
    recordRecentGif(gif('two'))
    recordRecentGif(gif('one'))

    expect(getRecentEmojis()).toEqual(['😀', '🔥'])
    expect(getRecentGifs().map((entry) => entry.id)).toEqual(['one', 'two'])
  })

  it('toggles GIF favorites without duplicates', () => {
    toggleFavoriteGif(gif('one'))
    toggleFavoriteGif(gif('two'))
    toggleFavoriteGif(gif('one'))

    expect(getFavoriteGifs().map((entry) => entry.id)).toEqual(['two'])
  })

  it('drops malformed or non-https media loaded from storage', () => {
    localStorage.setItem('voxpery-expression-favorite-gif-v1', JSON.stringify([
      { id: 'unsafe', label: 'Unsafe', url: 'javascript:alert(1)', keywords: [] },
      gif('safe'),
    ]))

    expect(getFavoriteGifs().map((entry) => entry.id)).toEqual(['safe'])
  })
})
