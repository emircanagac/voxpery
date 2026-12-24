import { afterEach, describe, expect, it } from 'vitest'
import { applyLanguage } from './i18n'
import { serverColor, serverLetters } from './serverLetters'

describe('server letters', () => {
  afterEach(() => applyLanguage('en'))

  it.each([
    ['Kalabalık Oyuncular Kulübü', 'KO'],
    ['Fener', 'FE'],
    ['x', 'X'],
    ['voxpery-community', 'VC'],
    ['🎮 Oyun Gecesi', 'OG'],
    ['🎮Oyun', 'OY'],
    ['  Şafak  Çay ', 'ŞÇ'],
    ['42 Club', '4C'],
    ['∞', '∞'],
    ['👨‍👩‍👧 🎉', '👨‍👩‍👧'],
    ['', '?'],
  ])('%s is %s', (name, letters) => expect(serverLetters(name)).toBe(letters))

  it('writes Turkish capitals in the Turkish interface', async () => {
    expect(serverLetters('istanbul ışık')).toBe('II')
    await applyLanguage('tr')
    expect(serverLetters('istanbul ışık')).toBe('İI')
  })

  it('keeps the color of a server and tells servers apart', () => {
    expect(serverColor('server-1')).toBe(serverColor('server-1'))
    const colors = new Set(Array.from({ length: 40 }, (_, index) => serverColor(`server-${index}`)))
    expect(colors.size).toBeGreaterThan(5)
  })
})
