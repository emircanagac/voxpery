export interface MessageSearchFilters {
    text: string
    from?: string
    hasAttachment: boolean
}

export function parseMessageSearchInput(input: string): MessageSearchFilters {
    const tokens = input.trim().split(/\s+/).filter(Boolean)
    const textParts: string[] = []
    let from: string | undefined
    let hasAttachment = false

    for (const token of tokens) {
        const lower = token.toLowerCase()
        if (lower === 'has:attachment' || lower === 'has:attachments') {
            hasAttachment = true
            continue
        }
        if (lower === 'from:') {
            continue
        }
        if (lower.startsWith('from:') && token.length > 'from:'.length) {
            from = token.slice('from:'.length).replace(/^@/, '').trim()
            continue
        }
        textParts.push(token)
    }

    return {
        text: textParts.join(' '),
        from: from || undefined,
        hasAttachment,
    }
}

/** Results listed for one search. */
export const SEARCH_RESULT_LIMIT = 100

/** Asks for one more result than is listed, which tells whether there are more. */
export function buildMessageSearchQuery(input: string, days: number | null = null, limit = SEARCH_RESULT_LIMIT + 1): string {
    const filters = parseMessageSearchInput(input)
    const params = new URLSearchParams()
    params.set('q', filters.text)
    params.set('limit', String(limit))
    if (filters.from) params.set('from', filters.from)
    if (filters.hasAttachment) params.set('has_attachment', 'true')
    if (days) params.set('days', String(days))
    return params.toString()
}

/** The typed query with its `from:` filter set to a person, or taken out. */
export function withSearchAuthor(input: string, username: string | null): string {
    const rest = input.trim().split(/\s+/).filter((token) => token && !token.toLowerCase().startsWith('from:'))
    return [...rest, ...(username ? [`from:${username}`] : [])].join(' ')
}

/** The typed query with the `has:attachment` filter put in or taken out. */
export function withSearchFiles(input: string, onlyFiles: boolean): string {
    const rest = input.trim().split(/\s+/).filter((token) => token && !/^has:attachments?$/i.test(token))
    return [...rest, ...(onlyFiles ? ['has:attachment'] : [])].join(' ')
}

/** The time spans offered next to the results; `null` searches everything. */
export const SEARCH_DAYS = [1, 7, 30, 365] as const

// As the server compares: one letter for one letter, so positions stay those of the shown text.
const foldForMatch = (text: string) => text
    .split('')
    .map((char) => ('İIı'.includes(char) ? 'i' : char.toLowerCase().length === 1 ? char.toLowerCase() : char))
    .join('')

export interface TextPart {
    text: string
    match: boolean
}

/** Splits a text at the places where the searched words stand, in the order of the text. */
export function markMatches(text: string, term: string): TextPart[] {
    const folded = foldForMatch(text)
    const wanted = foldForMatch(term.trim())
    if (!wanted) return [{ text, match: false }]
    const parts: TextPart[] = []
    let from = 0
    for (let at = folded.indexOf(wanted); at >= 0; at = folded.indexOf(wanted, from)) {
        if (at > from) parts.push({ text: text.slice(from, at), match: false })
        from = at + wanted.length
        parts.push({ text: text.slice(at, from), match: true })
    }
    if (from < text.length) parts.push({ text: text.slice(from), match: false })
    return parts
}

/** A part of a long text around the first match, so the searched word is always in the result. */
export function excerptAround(text: string, term: string, maxLength = 280): string {
    if (text.length <= maxLength) return text
    const at = foldForMatch(text).indexOf(foldForMatch(term.trim()))
    const start = at > maxLength - term.length - 40 ? at - 60 : 0
    const end = start + maxLength
    return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}
