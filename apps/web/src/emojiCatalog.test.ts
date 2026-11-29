import { describe, expect, it } from 'vitest'
import data from 'emojibase-data/en/compact.json'
import versions from 'emojibase-data/versions/emoji.json'
import { buildEmojiCatalog, newerEmojiHexcodes, searchEmojiOptions, type CompactEmojiEntry } from './emojiCatalog'
import { TURKISH_EMOJI_KEYWORDS } from './emojiTurkishKeywords'

const catalog = buildEmojiCatalog(
    data as Array<CompactEmojiEntry & { hexcode?: string }>,
    newerEmojiHexcodes(versions as Record<string, string[]>),
    TURKISH_EMOJI_KEYWORDS,
)
const search = (query: string) => searchEmojiOptions(catalog.all, query).map((option) => option.emoji)

describe('emoji catalog', () => {
    it('holds the full emoji list in its Unicode categories, animals included', () => {
        expect(catalog.all.length).toBeGreaterThan(1800)
        expect(catalog.categories.map((category) => category.id)).toEqual([
            'smileys', 'people', 'nature', 'food', 'travel', 'activities', 'objects', 'symbols', 'flags',
        ])
        const nature = catalog.categories.find((category) => category.id === 'nature')!.emojis.map((option) => option.emoji)
        for (const animal of ['🐱', '🐶', '🦊']) expect(nature).toContain(animal)
        expect(new Set(catalog.all.map((option) => option.emoji)).size).toBe(catalog.all.length)
    })

    it('finds the cat first for "cat" and never the palm tree', () => {
        const results = search('cat')
        expect(results.slice(0, 5)).toContain('🐱')
        expect(results).not.toContain('🌴')
        expect(results).not.toContain('🏖️')
    })

    it('finds several smiling faces for "smile"', () => {
        const smiles = search('smile')
        expect(smiles.length).toBeGreaterThanOrEqual(3)
        expect(smiles).toEqual(expect.arrayContaining(['😀', '😄']))
    })

    it('finds dogs, foxes and Turkish words', () => {
        expect(search('dog').slice(0, 5)).toContain('🐶')
        expect(search('fox')).toContain('🦊')
        expect(search('kalp').slice(0, 3)).toContain('❤️')
        expect(search('KALP')).toContain('❤️')
        expect(search('gülmek')).toContain('😂')
        expect(search('gulmek')).toContain('😂')
    })

    it('leaves out emoji newer than most systems can draw', () => {
        const newer = newerEmojiHexcodes(versions as Record<string, string[]>)
        expect(newer.size).toBeGreaterThan(0)
        expect(catalog.all.some((option) => newer.has([...option.emoji].map((ch) => ch.codePointAt(0)!.toString(16).toUpperCase()).join('-')))).toBe(false)
    })
})
