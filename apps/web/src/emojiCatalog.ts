import { t } from './i18n'
import { useEffect, useState } from 'react'
import type { EmojiCategory, EmojiOption } from './emoji'
import { recoverFromStaleBuild } from './staleBuild'
import { foldSearchText } from './textSearch'

/** The fields of an emojibase compact entry the picker uses. */
export type CompactEmojiEntry = {
    unicode: string
    label: string
    group?: number
    order?: number
    tags?: string[]
    emoticon?: string | string[]
}

export type EmojiCatalog = {
    categories: EmojiCategory[]
    all: EmojiOption[]
}

/**
 * Picker tabs in Unicode group order. Group 2 (skin tone and hair components) is no emoji of
 * its own and is left out, as are entries without a group (regional indicator letters).
 */
const CATEGORY_BY_GROUP: Record<number, { id: string; label: string; icon: string }> = {
    0: { id: 'smileys', label: t('Smileys & emotion'), icon: '😀' },
    1: { id: 'people', label: t('People & body'), icon: '👋' },
    3: { id: 'nature', label: t('Animals & nature'), icon: '🐱' },
    4: { id: 'food', label: t('Food & drink'), icon: '🍕' },
    5: { id: 'travel', label: t('Travel & places'), icon: '✈️' },
    6: { id: 'activities', label: t('Activities'), icon: '⚽' },
    7: { id: 'objects', label: t('Objects'), icon: '💡' },
    8: { id: 'symbols', label: t('Symbols'), icon: '❤️' },
    9: { id: 'flags', label: t('Flags'), icon: '🏁' },
}

/**
 * Emoji newer than this are left out: Windows 10 and older phones draw them as empty boxes. The
 * dataset maps each Emoji version to its hexcodes.
 */
export const MAX_EMOJI_VERSION = 15.1

export function newerEmojiHexcodes(versions: Record<string, string[]>, maxVersion = MAX_EMOJI_VERSION): Set<string> {
    const newer = new Set<string>()
    for (const [version, hexcodes] of Object.entries(versions)) {
        if (Number.parseFloat(version) > maxVersion) for (const hexcode of hexcodes) newer.add(hexcode)
    }
    return newer
}

/** The shortcode list leaves out the variation selector that the emoji list has. */
const bareHexcode = (hexcode: string) => hexcode.replaceAll('-FE0F', '')

export function buildEmojiCatalog(
    entries: Array<CompactEmojiEntry & { hexcode?: string }>,
    newer: Set<string>,
    turkishKeywords: Record<string, string[]>,
    shortcodes: Record<string, string | string[]> = {},
): EmojiCatalog {
    const shortcodesByEmoji = new Map(Object.entries(shortcodes).map(([hexcode, names]) => [bareHexcode(hexcode), [names].flat()]))
    const byGroup = new Map<number, EmojiOption[]>()
    const sorted = [...entries].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    for (const entry of sorted) {
        if (entry.group === undefined || !CATEGORY_BY_GROUP[entry.group]) continue
        if (entry.hexcode && newer.has(entry.hexcode)) continue
        const emoticons = typeof entry.emoticon === 'string' ? [entry.emoticon] : entry.emoticon ?? []
        const option: EmojiOption = {
            emoji: entry.unicode,
            label: entry.label,
            keywords: [...(entry.tags ?? []), ...emoticons, ...(turkishKeywords[entry.unicode] ?? [])],
            shortcodes: entry.hexcode ? shortcodesByEmoji.get(bareHexcode(entry.hexcode)) : undefined,
        }
        const list = byGroup.get(entry.group) ?? []
        list.push(option)
        byGroup.set(entry.group, list)
    }
    const categories = Object.entries(CATEGORY_BY_GROUP)
        .map(([group, category]) => ({ ...category, emojis: byGroup.get(Number(group)) ?? [] }))
        .filter((category) => category.emojis.length > 0)
    return { categories, all: categories.flatMap((category) => category.emojis) }
}

const splitWords = (text: string) => text.split(/[\s:,_-]+/).filter(Boolean)

const CONTAINS_RANK = 4

/** How well an emoji matches a folded query; lower is better, null for no match. */
function matchRank(option: EmojiOption, needle: string): number | null {
    const label = foldSearchText(option.label)
    const keywords = option.keywords.map(foldSearchText)
    if (label === needle) return 0
    if (splitWords(label).includes(needle)) return 1
    if (keywords.includes(needle) || keywords.some((keyword) => splitWords(keyword).includes(needle))) return 2
    const words = [label, ...keywords].flatMap(splitWords)
    if (label.startsWith(needle) || words.some((word) => word.startsWith(needle))) return 3
    if ([label, ...keywords].some((text) => text.includes(needle))) return CONTAINS_RANK
    return null
}

/**
 * Emoji matching the query, best first: the name itself ("cat"), a word of the name
 * ("cat face"), a search word, then words that start with the query ("smiley"), and last text
 * that only contains it. Shorter names come first among equals. Case and Turkish letters do
 * not matter.
 */
export function searchEmojiOptions(options: EmojiOption[], query: string, worstRank = CONTAINS_RANK): EmojiOption[] {
    const needle = foldSearchText(query.trim())
    if (!needle) return options
    const ranked: Array<{ option: EmojiOption; rank: number; index: number }> = []
    options.forEach((option, index) => {
        const rank = matchRank(option, needle)
        if (rank !== null && rank <= worstRank) ranked.push({ option, rank, index })
    })
    return ranked
        .sort((a, b) => a.rank - b.rank || a.option.label.length - b.option.label.length || a.index - b.index)
        .map((entry) => entry.option)
}

/** The name shown for an emoji in the message box, such as `:smile:`. */
export function emojiShortcode(option: EmojiOption): string {
    return `:${option.shortcodes?.[0] ?? option.label.toLowerCase().split(/[\s:,-]+/).join('_')}:`
}

/**
 * Emoji for a name being typed after a colon: those whose own name is or starts with it, shortest
 * first, then the best of the search. Text that only contains it is left out, so letters after a
 * colon that name no emoji offer nothing.
 */
export function suggestEmoji(options: EmojiOption[], typed: string, limit: number): EmojiOption[] {
    const name = foldSearchText(typed)
    const named = options.flatMap((option) => {
        const matches = (option.shortcodes ?? []).filter((shortcode) => shortcode.startsWith(name))
        return matches.length ? [{ option, length: Math.min(...matches.map((shortcode) => shortcode.length)) }] : []
    }).sort((a, b) => a.length - b.length).map((entry) => entry.option)
    const searched = searchEmojiOptions(options, name.replaceAll('_', ' '), CONTAINS_RANK - 1)
    return [...new Set([...named, ...searched])].slice(0, limit)
}

let loadedCatalog: EmojiCatalog | null = null
let catalogRequest: Promise<EmojiCatalog> | null = null

/** Loads the full emoji list once, as its own chunk, the first time a picker opens or an emoji name is typed. */
export function loadEmojiCatalog(): Promise<EmojiCatalog> {
    catalogRequest ??= Promise.all([
        import('emojibase-data/en/compact.json'),
        import('emojibase-data/versions/emoji.json'),
        import('./emojiTurkishKeywords'),
        import('emojibase-data/en/shortcodes/github.json'),
    ]).then(([data, versions, turkish, shortcodes]) => {
        loadedCatalog = buildEmojiCatalog(
            data.default as Array<CompactEmojiEntry & { hexcode?: string }>,
            newerEmojiHexcodes(versions.default as Record<string, string[]>),
            turkish.TURKISH_EMOJI_KEYWORDS,
            shortcodes.default as Record<string, string | string[]>,
        )
        return loadedCatalog
    }).catch((error: unknown) => {
        catalogRequest = null
        // A tab of an older build reloads (or, in a call, says a new version is ready).
        recoverFromStaleBuild(error)
        throw error
    })
    return catalogRequest
}

/** The emoji list, or null while it loads. It is loaded only once `needed`. */
export function useEmojiCatalog(needed = true): EmojiCatalog | null {
    const [catalog, setCatalog] = useState<EmojiCatalog | null>(loadedCatalog)
    useEffect(() => {
        if (catalog || !needed) return
        let active = true
        void loadEmojiCatalog().then((next) => { if (active) setCatalog(next) }).catch(() => { /* The quick list stays. */ })
        return () => { active = false }
    }, [catalog, needed])
    return catalog
}
