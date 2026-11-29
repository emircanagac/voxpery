import type { AutoModRule } from './api'

// Mirrors `apps/server/src/services/automod.rs` so the rule tester in Server Settings gives the
// same answer as the server. Keep both in sync when the matching rules change.

function isIgnoredChar(ch: string): boolean {
    const code = ch.codePointAt(0) ?? 0
    return /\p{Cc}/u.test(ch)
        || code === 0x00ad
        || code === 0x034f
        || code === 0x061c
        || code === 0x180e
        || (code >= 0x200b && code <= 0x200f)
        || (code >= 0x202a && code <= 0x202e)
        || (code >= 0x2060 && code <= 0x206f)
        || code === 0xfeff
        || code === 0x0307
}

const TURKISH_FOLD: Record<string, string> = {
    I: 'i', İ: 'i', ı: 'i', Î: 'i', î: 'i',
    Ş: 's', ş: 's',
    Ğ: 'g', ğ: 'g',
    Ü: 'u', ü: 'u', Û: 'u', û: 'u',
    Ö: 'o', ö: 'o',
    Ç: 'c', ç: 'c',
    Â: 'a', â: 'a',
}

/** Lowercases text and folds Turkish letters, so `İYİ`, `ISLAK` or `sikayet` match their rules. */
export function normalizeAutoModText(input: string): string {
    let out = ''
    for (const ch of input) {
        if (isIgnoredChar(ch)) continue
        const folded = TURKISH_FOLD[ch]
        out += folded ?? [...ch.toLowerCase()].filter((lower) => lower !== '\u0307').join('')
    }
    return out
}

const LINK_TLDS = new Set([
    'ai', 'app', 'au', 'biz', 'br', 'ca', 'cc', 'cloud', 'club', 'cn', 'co', 'com', 'de', 'dev',
    'es', 'eu', 'fr', 'gg', 'info', 'io', 'jp', 'kr', 'ly', 'me', 'net', 'nl', 'online', 'org',
    'pl', 'ru', 'shop', 'site', 'su', 'tech', 'tr', 'tv', 'uk', 'xyz',
])

const ALPHANUMERIC = /^[\p{Alphabetic}\p{N}]$/u

function isLinkHost(token: string): boolean {
    const host = token.replace(/^[.\-_]+|[.\-_]+$/g, '')
    const labels = host.split('.')
    const tld = labels.pop()
    if (tld === undefined || labels.length === 0) return false
    const namesAreValid = labels.every((label) =>
        label.length > 0 && [...label].every((ch) => ch === '-' || ALPHANUMERIC.test(ch)))
    return namesAreValid && (LINK_TLDS.has(tld) || labels[0] === 'www')
}

function hasLink(content: string): boolean {
    if (content.includes('http://') || content.includes('https://')) return true
    return content.split(/[^\p{Alphabetic}\p{N}.\-@_]/u).some(isLinkHost)
}

function hasInviteLink(content: string): boolean {
    return content.includes('discord.gg/')
        || content.includes('discord.com/invite/')
        || content.includes('discordapp.com/invite/')
        || content.includes('/invite/')
}

export function autoModMentionCount(content: string): number {
    const chars = [...content]
    let count = 0
    for (let i = 0; i < chars.length; i += 1) {
        if (chars[i] !== '@') continue
        const prev = chars[i - 1]
        const next = chars[i + 1]
        const prevIsBoundary = prev === undefined || !/[A-Za-z0-9_.]/.test(prev)
        if (prevIsBoundary && next !== undefined && /[A-Za-z0-9_]/.test(next)) count += 1
    }
    return count
}

export function autoModRuleMatches(
    rule: Pick<AutoModRule, 'trigger_type' | 'pattern' | 'mention_limit'>,
    text: string,
): boolean {
    const content = normalizeAutoModText(text)
    switch (rule.trigger_type) {
        case 'blocked_keyword': {
            const pattern = normalizeAutoModText(rule.pattern?.trim() ?? '')
            return pattern.length > 0 && content.includes(pattern)
        }
        case 'invite_filter':
            return hasInviteLink(content)
        case 'link_filter':
            return hasLink(content)
        case 'mention_spam':
            return autoModMentionCount(content) >= Math.max(rule.mention_limit ?? 5, 1)
        default:
            return false
    }
}
