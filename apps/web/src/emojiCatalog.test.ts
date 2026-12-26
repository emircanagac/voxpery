import { describe, expect, it } from 'vitest'
import data from 'emojibase-data/en/compact.json'
import versions from 'emojibase-data/versions/emoji.json'
import { buildEmojiCatalog, emojiShortcode, loadEmojiCatalog, newerEmojiHexcodes, searchEmojiOptions, suggestEmoji, type CompactEmojiEntry } from './emojiCatalog'
import { typedEmojiName } from './hooks/useEmojiSuggest'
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

describe('emoji names typed after a colon', () => {
    it('reads a name before the cursor, but no time, link or face', () => {
        const at = (text: string) => typedEmojiName(text, text.length)
        expect(at('see you :smi')).toEqual({ start: 8, text: ':smi', name: 'smi' })
        expect(at(':smile:')).toEqual({ start: 0, text: ':smile:', name: 'smile' })
        expect(at('😀:gülü')).toMatchObject({ name: 'gülü' })
        expect(at(':+1')).toMatchObject({ name: '+1' })
        expect(typedEmojiName(':smile there', 4)).toMatchObject({ name: 'smi' })
        for (const text of ['21:30', 'at 21:30', 'https://a.example', 'https:ab', ':)', ':D', ':-P', ':-)', ': smile', ':s', 'note:this', '::ab', ':30']) {
            expect(at(text), text).toBeNull()
        }
    })

    it('offers the named emoji first and nothing for text that only appears inside a word', async () => {
        const { all } = await loadEmojiCatalog()
        const names = (typed: string) => suggestEmoji(all, typed, 8).map(emojiShortcode)
        expect(names('smile')[0]).toBe(':smile:')
        expect(names('smi').slice(0, 3)).toEqual([':smile:', ':smirk:', ':smiley:'])
        expect(suggestEmoji(all, 'thumbsup', 8)[0].emoji).toBe('👍')
        expect(suggestEmoji(all, '+1', 8)[0].emoji).toBe('👍')
        expect(suggestEmoji(all, 'heart', 8)[0].emoji).toBe('❤️')
        expect(suggestEmoji(all, 'kalp', 8).map((option) => option.emoji)).toContain('❤️')
        expect(names('xqz')).toEqual([])
        expect(names('smi').length).toBeLessThanOrEqual(8)
    })
})
