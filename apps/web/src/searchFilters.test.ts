import { describe, expect, it } from 'vitest'
import { buildMessageSearchQuery, excerptAround, markMatches, parseMessageSearchInput } from './searchFilters'

describe('message search filters', () => {
    it('keeps plain text searches unchanged', () => {
        expect(parseMessageSearchInput('hello world')).toEqual({
            text: 'hello world',
            from: undefined,
            hasAttachment: false,
        })
    })

    it('extracts author and attachment filters', () => {
        expect(parseMessageSearchInput('from:@alice has:attachment release notes')).toEqual({
            text: 'release notes',
            from: 'alice',
            hasAttachment: true,
        })
    })

    it('ignores incomplete author filter tokens while typing', () => {
        expect(parseMessageSearchInput('from:')).toEqual({
            text: '',
            from: undefined,
            hasAttachment: false,
        })
    })

    it('builds URL query parameters for filters', () => {
        expect(buildMessageSearchQuery('from:bob has:attachments', null, 25)).toBe(
            'q=&limit=25&from=bob&has_attachment=true',
        )
        expect(buildMessageSearchQuery('plan', 7, 25)).toBe('q=plan&limit=25&days=7')
    })

    it('marks every match, with the Turkish letters the server treats as the same', () => {
        const marked = (text: string, term: string) => markMatches(text, term).map((part) => part.match ? `[${part.text}]` : part.text).join('')
        expect(marked('İzmir, IZMIR ve izmir', 'ızmir')).toBe('[İzmir], [IZMIR] ve [izmir]')
        expect(marked('start restart', 'START')).toBe('[start] re[start]')
        expect(marked('a+b (c)', '+b (')).toBe('a[+b (]c)')
        expect(marked('nothing', '')).toBe('nothing')
        expect(marked('ß and ẞ', 'and')).toBe('ß [and] ẞ')
    })

    it('shortens a long text around the match', () => {
        const text = `${'word '.repeat(200)}needle ${'word '.repeat(200)}`
        const excerpt = excerptAround(text, 'NEEDLE')
        expect(excerpt).toContain('needle')
        expect(excerpt.length).toBeLessThan(290)
        expect(excerpt.startsWith('…') && excerpt.endsWith('…')).toBe(true)
        expect(excerptAround('short needle', 'needle')).toBe('short needle')
        expect(excerptAround(text, 'word').startsWith('word')).toBe(true)
    })
})
