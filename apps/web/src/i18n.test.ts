import { isValidElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import en from './locales/en.json'
import tr from './locales/tr.json'
import { applyLanguage, getLanguage, getLocaleTag, LANGUAGE_STORAGE_KEY, preferredLanguage, t } from './i18n'
import { tRich } from './i18nRich'
import { extractServerMessages, extractTranslationKeys, extractVoiceErrors, VOICE_ERROR_SOURCE } from './i18nKeys'

const sources = import.meta.glob(['./**/*.ts', './**/*.tsx', '!./**/*.test.ts', '!./**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

// The server's error messages are shown translated too (vitest.config.ts allows reading them).
const serverSources = import.meta.glob('../../server/src/**/*.rs', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const placeholders = (text: string) => [...text.matchAll(/\{(\w*)\}/g)].map((match) => match[1]).sort()

describe('translations', () => {
    afterEach(async () => {
        await applyLanguage('en')
        localStorage.clear()
    })

    it('has an English and a Turkish entry for every text the interface shows, and nothing more', () => {
        const used = new Set(Object.values(sources).flatMap(extractTranslationKeys))
        const voiceErrors = Object.entries(sources).filter(([file]) => VOICE_ERROR_SOURCE.test(file)).map(([, source]) => extractVoiceErrors(source))
        expect(voiceErrors.map((texts) => texts.length > 1)).toEqual([true, true, true, true])
        for (const text of voiceErrors.flat()) used.add(text)
        expect(Object.keys(serverSources).length).toBeGreaterThan(10)
        for (const source of Object.values(serverSources)) {
            for (const message of extractServerMessages(source)) used.add(message)
        }
        expect(used.size).toBeGreaterThan(1000)
        expect(Object.keys(en).sort()).toEqual([...used].sort())
        expect(Object.keys(tr).sort()).toEqual([...used].sort())
        for (const [key, value] of Object.entries(tr as Record<string, string>)) {
            expect(value.trim(), key).not.toBe('')
            expect(placeholders(value), key).toEqual(placeholders(key))
        }
    })

    it('shows the chosen language, with dates and server errors in it', async () => {
        const dictionary = tr as Record<string, string>
        expect(t('Settings')).toBe('Settings')
        await applyLanguage('tr')
        expect(getLanguage()).toBe('tr')
        expect(getLocaleTag()).toBe('tr-TR')
        expect(document.documentElement.lang).toBe('tr')
        expect(t('Settings')).toBe(dictionary.Settings)
        expect(t('Welcome to {{name}}', { name: 'Kurtlar' })).toBe(dictionary['Welcome to {{name}}'].replace('{{name}}', 'Kurtlar'))
        // A server error, with and without its code, and text nobody translated.
        expect(t('Authentication required')).toBe(dictionary['Authentication required'])
        expect(t('FEATURE_DISABLED:Authentication required')).toBe(`FEATURE_DISABLED:${dictionary['Authentication required']}`)
        expect(t('Missing text stays {{what}}', { what: 'English' })).toBe('Missing text stays English')
        // Server messages with values in them: the server's own words are translated, people's are not.
        expect(t('About me must be 190 characters or fewer')).toBe('Hakkımda en fazla 190 karakter olmalı')
        expect(t('Channel name must be 1-100 characters')).toBe('Kanal adı 1-100 karakter olmalı')
        expect(t('CONFLICT:A group can have at most 10 members')).toBe('CONFLICT:Bir grupta en fazla 10 üye olabilir')
        expect(t('Message blocked by AutoMod rule: Settings')).toBe('Mesaj AutoMod kuralı tarafından engellendi: Settings')
        const parts = tRich('Kick {{name}}? They will be removed from the server.', { name: 'Ada' })
        expect(parts.every(isValidElement)).toBe(true)
    })

    it('suggests Turkish for a Turkish browser until a choice is stored', () => {
        Object.defineProperty(navigator, 'languages', { configurable: true, value: ['tr-TR', 'en'] })
        expect(preferredLanguage()).toBe('tr')
        localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en')
        expect(preferredLanguage()).toBe('en')
        Object.defineProperty(navigator, 'languages', { configurable: true, value: ['en-US'] })
        localStorage.clear()
        expect(preferredLanguage()).toBe('en')
    })
})
