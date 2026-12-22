/**
 * Interface language. English text is written in the code and is its own key (the text
 * "Send DM" is looked up as "Send DM").
 * Other languages are dictionaries from that English text to the translation, loaded only when
 * the language is chosen, so English users download nothing extra. A missing translation falls
 * back to English. Server messages are English sentences too, so they translate the same way when
 * the dictionary has them.
 *
 * The dictionary is loaded before any module that imports this one runs (top-level await), so
 * texts kept in module constants are translated too. Choosing another language reloads the page.
 */
export type Language = 'en' | 'tr'

export const LANGUAGE_STORAGE_KEY = 'voxpery-settings-language'

type Dictionary = Record<string, string>

const loaders: Record<Exclude<Language, 'en'>, () => Promise<{ default: Dictionary }>> = {
    tr: () => import('./locales/tr.json'),
}

let language: Language = 'en'
let dictionary: Dictionary = {}

export function isLanguage(value: unknown): value is Language {
    return value === 'en' || value === 'tr'
}

export function getLanguage(): Language {
    return language
}

/** The language of the interface right now as a BCP 47 tag for dates and numbers. */
export function getLocaleTag(): string {
    return language === 'tr' ? 'tr-TR' : 'en-US'
}

/** The translation of `text` without placeholders filled in; English text when there is none. */
export function lookup(text: string): string {
    if (language === 'en') return text
    const found = dictionary[text]
    if (found !== undefined) return found
    // Server errors may carry a code: "FEATURE_DISABLED:Registration is closed."
    const coded = /^([A-Z_]+):(.+)$/s.exec(text)
    if (coded) return `${coded[1]}:${dictionary[coded[2]] ?? fillServerTemplate(coded[2]) ?? coded[2]}`
    return fillServerTemplate(text) ?? text
}

interface ServerTemplate {
    slots: string[]
    pattern: RegExp
    text: string
}

/**
 * Server messages with values in them are listed the way the server writes them, with single
 * braces: "{field_name} must be {max_chars} characters or fewer".
 */
let serverTemplates: ServerTemplate[] | null = null

const SERVER_SLOT = /\{(\w*)\}/

function findServerTemplates(): ServerTemplate[] {
    return Object.keys(dictionary)
        .filter((key) => !key.includes('{{') && SERVER_SLOT.test(key))
        // The most specific one first.
        .sort((first, second) => second.length - first.length)
        .map((key) => {
            // Splitting on a pattern with a group gives text, slot, text, slot, ..., text.
            const parts = key.split(SERVER_SLOT)
            const pattern = parts.map((part, index) => index % 2 ? '(.+?)' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('')
            return { slots: parts.filter((_, index) => index % 2), pattern: new RegExp(`^${pattern}$`, 's'), text: dictionary[key] }
        })
}

function fillServerTemplate(message: string): string | undefined {
    serverTemplates ??= findServerTemplates()
    for (const { slots, pattern, text } of serverTemplates) {
        const values = pattern.exec(message)?.slice(1)
        if (!values) continue
        // A named slot holds the server's own word ("About me"); `{}` may hold text people wrote.
        const unnamed = values.filter((_, index) => !slots[index])
        return text.replace(/\{(\w*)\}/g, (slot, name: string) => {
            if (!name) return unnamed.shift() ?? slot
            const value = values[slots.indexOf(name)]
            return value === undefined ? slot : dictionary[value] ?? value
        })
    }
    return undefined
}

/** Translates English interface text; `{{name}}` placeholders take `values`. */
export function t(text: string, values?: Record<string, string | number>): string {
    const translated = lookup(text)
    if (!values) return translated
    return translated.replace(/\{\{(\w+)\}\}/g, (match, name: string) => (name in values ? String(values[name]) : match))
}

/** The stored choice, or the browser's language when nothing is stored (Turkish only for tr-*). */
export function preferredLanguage(): Language {
    try {
        const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
        if (isLanguage(stored)) return stored
    } catch { /* Storage may be unavailable. */ }
    const browser = typeof navigator === 'undefined' ? '' : (navigator.languages?.[0] ?? navigator.language ?? '')
    return browser.toLowerCase().startsWith('tr') ? 'tr' : 'en'
}

/** Loads a language's dictionary and makes it the interface language; English needs none. */
export async function applyLanguage(next: Language): Promise<void> {
    serverTemplates = null
    dictionary = next === 'en' ? {} : (await loaders[next]()).default
    language = next
    if (typeof document !== 'undefined') document.documentElement.lang = next
}

// A failed dictionary load keeps English.
await applyLanguage(preferredLanguage()).catch(() => applyLanguage('en'))
