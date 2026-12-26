import { useState, type ReactNode } from 'react'
import { CalendarDays, ChevronDown, ChevronRight, LoaderCircle, Paperclip, User, X } from 'lucide-react'
import type { MessageWithAuthor } from '../api'
import { formatDateTime, formatTime } from '../dateFormat'
import { useReadableTextColor } from '../hooks/useReadableTextColor'
import { t } from '../i18n'
import { buttonAnchor } from '../menuAnchor'
import { messagePreviewText } from '../replyPreview'
import {
    excerptAround, markMatches, parseMessageSearchInput, SEARCH_DAYS, SEARCH_RESULT_LIMIT, withSearchAuthor, withSearchFiles,
} from '../searchFilters'
import AvatarImage from './AvatarImage'
import { blockedMessageText } from '../blockedMessages'
import { parseReplyContent } from './chatMessageLayout'
import Menu, { MenuItem, type MenuAnchor } from './Menu'

/** What a search covers besides its text. Kept by the page, which sends the search. */
export interface MessageSearchOptions {
    /** Only messages of the last so many days; `null` for all. */
    days: number | null
    onDaysChange: (days: number | null) => void
    /** Servers only: this channel or every channel the user can see. */
    scope?: {
        channelLabel: string
        wholeServer: boolean
        onChange: (wholeServer: boolean) => void
        labelOf: (channelId: string) => string | undefined
    }
}

const DAYS_LABEL: Record<(typeof SEARCH_DAYS)[number], string> = {
    1: t('Last 24 hours'),
    7: t('Last 7 days'),
    30: t('Last 30 days'),
    365: t('Last year'),
}

/** People offered for "From"; others can be typed as `from:name`. */
const MAX_PEOPLE = 100

function formatResultDate(value: string) {
    if (new Date(value).toDateString() === new Date().toDateString()) return t('Today at {{time}}', { time: formatTime(value) })
    return formatDateTime(value)
}

/** Who the message answers; clients before 1.0.0 wrote it into the text. */
function replyAuthorName(message: MessageWithAuthor): string | undefined {
    return message.reply_to?.author?.username ?? parseReplyContent(message.content)?.replyUsername
}

function MarkedText({ text, term }: { text: string; term: string }) {
    return markMatches(text, term).map((part, index) => part.match ? <mark key={index}>{part.text}</mark> : part.text)
}

function FilterMenu({ icon, label, active, menuLabel, children }: {
    icon: ReactNode
    label: string
    active: boolean
    menuLabel: string
    children: ReactNode
}) {
    const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
    return (
        <>
            <button
                type="button"
                className={`chat-search-chip${active ? ' is-active' : ''}`}
                aria-haspopup="menu"
                aria-expanded={!!anchor}
                onClick={(event) => setAnchor(anchor ? null : buttonAnchor(event))}
            >
                {icon}
                <span>{label}</span>
                <ChevronDown size={13} aria-hidden="true" />
            </button>
            {anchor && <Menu anchor={anchor} label={menuLabel} onClose={() => setAnchor(null)}>{children}</Menu>}
        </>
    )
}

/** Search results shown beside the conversation (a full-height sheet on compact layouts). */
export default function MessageSearchPanel({
    query,
    results,
    error,
    onRetry,
    scopeLabel,
    options,
    people = [],
    foldedAuthorIds,
    onQueryChange,
    jumpingMessageId,
    onGoToMessage,
    onClose,
}: {
    query: string
    /** `null` while the search is loading. */
    results: MessageWithAuthor[] | null
    /** Why the search failed; an empty result means that nothing matched. */
    error?: string | null
    onRetry?: () => void
    scopeLabel: string
    options?: MessageSearchOptions
    /** User names to choose from; whoever wrote a result comes first. */
    people?: string[]
    /** People whose messages stand folded; a result only says that there is one. */
    foldedAuthorIds?: ReadonlySet<string>
    /** The person and file filters are part of the typed text, as `from:` and `has:attachment`. */
    onQueryChange?: (query: string) => void
    jumpingMessageId?: string | null
    onGoToMessage: (message: MessageWithAuthor) => void
    onClose: () => void
}) {
    const readableTextColor = useReadableTextColor()
    const filters = parseMessageSearchInput(query)
    const count = results?.length ?? 0
    const hasMore = count > SEARCH_RESULT_LIMIT
    // The server sends the newest matches, oldest first.
    const newestFirst = results ? [...results].reverse().slice(0, SEARCH_RESULT_LIMIT) : []
    const scope = options?.scope
    const choices = [...new Set([
        ...newestFirst.map((message) => message.author?.username).filter((name): name is string => !!name),
        ...[...people].sort((a, b) => a.localeCompare(b)),
    ])].slice(0, MAX_PEOPLE)
    return (
        <aside className="chat-search-panel" aria-label={t('Search results')}>
            <div className="chat-search-panel-head">
                <div className="chat-search-panel-summary">
                    <span className="chat-search-panel-title">
                        {error ? t('Search failed') : results === null ? t('Searching…') : hasMore ? t('{{count}} results', { count: `${SEARCH_RESULT_LIMIT}+` }) : (count === 1 ? t('{{count}} result', { count }) : t('{{count}} results', { count }))}
                    </span>
                    <span className="chat-search-panel-scope">
                        {filters.text ? t('“{{query}}” in {{scope}}', { query: filters.text, scope: scopeLabel }) : scopeLabel}
                    </span>
                </div>
                <button type="button" className="chat-search-panel-close" onClick={onClose} aria-label={t('Dismiss search results')}>
                    <X size={16} aria-hidden />
                </button>
            </div>
            <div className="chat-search-filters" role="group" aria-label={t('Filters')}>
                {scope && [false, true].map((wholeServer) => (
                    <button
                        key={String(wholeServer)}
                        type="button"
                        className={`chat-search-chip${scope.wholeServer === wholeServer ? ' is-active' : ''}`}
                        aria-pressed={scope.wholeServer === wholeServer}
                        onClick={() => scope.onChange(wholeServer)}
                    >
                        <span>{wholeServer ? t('Whole server') : scope.channelLabel}</span>
                    </button>
                ))}
                {options && (
                    <FilterMenu
                        icon={<CalendarDays size={13} aria-hidden="true" />}
                        label={options.days ? DAYS_LABEL[options.days as keyof typeof DAYS_LABEL] : t('Any time')}
                        active={!!options.days}
                        menuLabel={t('When it was sent')}
                    >
                        {[null, ...SEARCH_DAYS].map((days) => (
                            <MenuItem key={days ?? 0} selected={options.days === days} onSelect={() => options.onDaysChange(days)}>
                                {days ? DAYS_LABEL[days] : t('Any time')}
                            </MenuItem>
                        ))}
                    </FilterMenu>
                )}
                {onQueryChange && (
                    <>
                        <FilterMenu
                            icon={<User size={13} aria-hidden="true" />}
                            label={filters.from ? t('From {{name}}', { name: filters.from }) : t('From anyone')}
                            active={!!filters.from}
                            menuLabel={t('Who sent it')}
                        >
                            <MenuItem selected={!filters.from} onSelect={() => onQueryChange(withSearchAuthor(query, null))}>{t('Anyone')}</MenuItem>
                            {choices.map((name) => (
                                <MenuItem key={name} selected={filters.from?.toLowerCase() === name.toLowerCase()} onSelect={() => onQueryChange(withSearchAuthor(query, name))}>
                                    {name}
                                </MenuItem>
                            ))}
                        </FilterMenu>
                        <button
                            type="button"
                            className={`chat-search-chip${filters.hasAttachment ? ' is-active' : ''}`}
                            aria-pressed={filters.hasAttachment}
                            onClick={() => onQueryChange(withSearchFiles(query, !filters.hasAttachment))}
                        >
                            <Paperclip size={13} aria-hidden="true" />
                            <span>{t('With a file')}</span>
                        </button>
                    </>
                )}
            </div>
            {error ? (
                <div className="chat-search-panel-empty chat-search-panel-error" role="alert">
                    <p>{t(error)}</p>
                    {onRetry && <button type="button" className="chat-search-panel-retry" onClick={onRetry}>{t('Try again')}</button>}
                </div>
            ) : results === null ? (
                <div className="chat-search-panel-empty" role="status">
                    <LoaderCircle size={18} className="chat-search-panel-spinner" aria-hidden />{' '}{t('Searching messages')}
                </div>
            ) : count === 0 ? (
                <div className="chat-search-panel-empty" role="status">{t('No messages found')}</div>
            ) : (
                <ul className="chat-search-panel-list">
                    {newestFirst.map((message) => {
                        const name = message.author?.username ?? t('Unknown')
                        const channel = scope?.wholeServer ? scope.labelOf(message.channel_id) : undefined
                        const color = message.author?.role_color
                        const files = message.attachments?.length ?? 0
                        const folded = !!foldedAuthorIds?.has(message.author?.user_id ?? '')
                        const text = excerptAround(messagePreviewText(message.content, Infinity), filters.text)
                        return (
                            <li key={message.id}>
                                <button
                                    type="button"
                                    className="chat-search-panel-item"
                                    title={t('Go to message')}
                                    onClick={() => onGoToMessage(message)}
                                    disabled={!!jumpingMessageId}
                                    aria-busy={jumpingMessageId === message.id}
                                >
                                    <span className="chat-search-panel-item-avatar" aria-hidden="true">
                                        {message.author?.avatar_url ? <AvatarImage url={message.author.avatar_url} /> : name.charAt(0).toUpperCase()}
                                    </span>
                                    <span className="chat-search-panel-item-main">
                                        <span className="chat-search-panel-item-head">
                                            <span className="chat-search-panel-item-author" style={color ? { color: readableTextColor(color) } : undefined}>{name}</span>
                                            {channel && <span className="chat-search-panel-item-channel">{channel}</span>}
                                            {message.created_at && (
                                                <span className="chat-search-panel-item-date">{formatResultDate(message.created_at)}</span>
                                            )}
                                        </span>
                                        <span className="chat-search-panel-item-content">{folded ? blockedMessageText() : <>
                                            {replyAuthorName(message) && (
                                                <span className="chat-search-panel-item-reply">{t('Reply to @')}{replyAuthorName(message)} </span>
                                            )}
                                            <MarkedText text={text} term={filters.text} />
                                            {files > 0 && (
                                                <span className="chat-search-panel-item-attachment">
                                                    <Paperclip size={12} aria-hidden="true" />
                                                    {files === 1 ? t('{{count}} file', { count: files }) : t('{{count}} files', { count: files })}
                                                </span>
                                            )}
                                        </>}</span>
                                    </span>
                                    <ChevronRight size={15} className="chat-search-panel-item-go" aria-hidden />
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
        </aside>
    )
}
