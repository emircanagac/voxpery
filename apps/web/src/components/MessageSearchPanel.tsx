import { t } from '../i18n'
import { ChevronRight, LoaderCircle, X } from 'lucide-react'
import type { MessageWithAuthor } from '../api'
import { parseReplyContent } from './chatMessageLayout'
import { formatDateTime } from '../dateFormat'
import { SEARCH_RESULT_LIMIT } from '../searchFilters'
import { messagePreviewText } from '../replyPreview'

function formatResultDate(value: string) {
    return formatDateTime(value)
}

/** Who the message answers; clients before 1.0.0 wrote it into the text. */
function replyAuthorName(message: MessageWithAuthor): string | undefined {
    return message.reply_to?.author?.username ?? parseReplyContent(message.content)?.replyUsername
}

/** Search results shown beside the conversation (a full-height sheet on compact layouts). */
export default function MessageSearchPanel({
    query,
    results,
    error,
    onRetry,
    scopeLabel,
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
    jumpingMessageId?: string | null
    onGoToMessage: (messageId: string) => void
    onClose: () => void
}) {
    const count = results?.length ?? 0
    const hasMore = count > SEARCH_RESULT_LIMIT
    // The server sends the newest matches, oldest first.
    const newestFirst = results ? [...results].reverse().slice(0, SEARCH_RESULT_LIMIT) : []
    return (
        <aside className="chat-search-panel" aria-label={t('Search results')}>
            <div className="chat-search-panel-head">
                <div className="chat-search-panel-summary">
                    <span className="chat-search-panel-title">
                        {error ? t('Search failed') : results === null ? t('Searching…') : hasMore ? t('{{count}} results', { count: `${SEARCH_RESULT_LIMIT}+` }) : (count === 1 ? t('{{count}} result', { count }) : t('{{count}} results', { count }))}
                    </span>
                    <span className="chat-search-panel-scope">
                        {t('“{{query}}” in {{scope}}', { query: query.trim(), scope: scopeLabel })}
                    </span>
                </div>
                <button type="button" className="chat-search-panel-close" onClick={onClose} aria-label={t('Dismiss search results')}>
                    <X size={16} aria-hidden />
                </button>
            </div>
            {error ? (
                <div className="chat-search-panel-empty chat-search-panel-error" role="alert">
                    <p>{t(error)}</p>
                    {onRetry && <button type="button" className="chat-search-panel-goto" onClick={onRetry}>{t('Try again')}</button>}
                </div>
            ) : results === null ? (
                <div className="chat-search-panel-empty" role="status">
                    <LoaderCircle size={18} className="chat-search-panel-spinner" aria-hidden />{' '}{t('Searching messages')}
                </div>
            ) : count === 0 ? (
                <div className="chat-search-panel-empty" role="status">{t('No messages found')}</div>
            ) : (
                <ul className="chat-search-panel-list">
                    {newestFirst.map((message) => (
                        <li key={message.id} className="chat-search-panel-item">
                            <div className="chat-search-panel-item-head">
                                <span className="chat-search-panel-item-author">{message.author?.username ?? t('Unknown')}</span>
                                {message.created_at && (
                                    <span className="chat-search-panel-item-date">{formatResultDate(message.created_at)}</span>
                                )}
                            </div>
                            <p className="chat-search-panel-item-content">
                                {replyAuthorName(message) && (
                                    <span className="chat-search-panel-item-reply">{t('Reply to @')}{replyAuthorName(message)} </span>
                                )}
                                {messagePreviewText(message.content, 280)}
                                {!message.content.trim() && (message.attachments?.length ?? 0) > 0 && (
                                    <span className="chat-search-panel-item-attachment">{t('Attachment')}</span>
                                )}
                            </p>
                            <button
                                type="button"
                                className="chat-search-panel-goto"
                                onClick={() => onGoToMessage(message.id)}
                                disabled={!!jumpingMessageId}
                                aria-busy={jumpingMessageId === message.id}
                            >
                                {t('Go to message')}
                                <ChevronRight size={14} aria-hidden />
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </aside>
    )
}
