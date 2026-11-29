import { describe, expect, it } from 'vitest'
import { autoModMentionCount, autoModRuleMatches, normalizeAutoModText } from './autoModRules'

const keyword = (pattern: string) => ({ trigger_type: 'blocked_keyword' as const, pattern, mention_limit: null })
const trigger = (trigger_type: 'invite_filter' | 'link_filter' | 'mention_spam', mention_limit: number | null = null) =>
    ({ trigger_type, pattern: null, mention_limit })

describe('autoModRules', () => {
    it('blocks Turkish keywords written in uppercase', () => {
        for (const [pattern, text] of [
            ['şikayet', 'BU BİR ŞİKAYET'],
            ['ıslak', 'ISLAK'],
            ['iyi', 'İYİ'],
            ['kötü', 'KÖTÜ'],
            ['İYİ', 'iyi'],
            ['ISLAK', 'ıslak'],
        ]) {
            expect(autoModRuleMatches(keyword(pattern), text), `${pattern} / ${text}`).toBe(true)
        }
    })

    it('blocks Turkish keywords typed without Turkish letters', () => {
        for (const [pattern, text] of [
            ['şikayet', 'bu bir sikayet'],
            ['sikayet', 'Bu bir şikâyet'],
            ['şikâyet', 'ŞIKAYET'],
            ['çöğüş', 'COGUS'],
            ['değil', 'DEGIL'],
        ]) {
            expect(autoModRuleMatches(keyword(pattern), text), `${pattern} / ${text}`).toBe(true)
        }
    })

    it('keeps other words apart after folding', () => {
        for (const [pattern, text] of [
            ['kötü', 'kot ve tutu'],
            ['şikayet', 'sikay'],
            ['iyi', 'iy i'],
            ['ıslak', 'islam'],
        ]) {
            expect(autoModRuleMatches(keyword(pattern), text), `${pattern} / ${text}`).toBe(false)
        }
    })

    it('drops zero-width, direction and combining-dot characters', () => {
        expect(normalizeAutoModText('ba\u200Bd\u202Ew\u0307ord')).toBe('badword')
        expect(normalizeAutoModText('İ')).toBe('i')
    })

    it('matches links and invites like the server', () => {
        for (const link of ['example.io', 'see site.dev for more', 'EXAMPLE.COM', '(bit.ly/abc),', 'www.example.museum', '-example.io-', 'https://exa\u200Bmple.com']) {
            expect(autoModRuleMatches(trigger('link_filter'), link), link).toBe(true)
        }
        for (const text of ['v1.2', 'a.b', 'object.compare', 'user.store', 'go.to the shop', 'wait...what', 'mail me at test@example.com', 'node.js and main.rs']) {
            expect(autoModRuleMatches(trigger('link_filter'), text), text).toBe(false)
        }
        expect(autoModRuleMatches(trigger('invite_filter'), 'discord.\u200Bgg/example')).toBe(true)
    })

    it('counts mentions like the server', () => {
        expect(autoModMentionCount('hello @one @two test@example.com')).toBe(2)
        expect(autoModRuleMatches(trigger('mention_spam', 2), 'hello @one @two')).toBe(true)
        expect(autoModRuleMatches(trigger('mention_spam', 3), 'hello @one @two')).toBe(false)
    })
})
