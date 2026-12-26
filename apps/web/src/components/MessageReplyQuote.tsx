import { t } from '../i18n'
import type { MessageReply } from '../types'
import { replySummary } from '../messageReplies'
import { blockedMessageText } from '../blockedMessages'

/** The answered message above a reply. A click goes to it; a deleted message only says so. */
export default function MessageReplyQuote({ reply, fromBlocked, isLoading, onGoToMessage }: {
    reply: MessageReply
    /** The answered message stands folded, so its text does not show here either. */
    fromBlocked?: boolean
    /** The answered message is being loaded. */
    isLoading?: boolean
    onGoToMessage: (messageId: string) => void
}) {
    const { id } = reply
    if (!id) {
        return (
            <div className="message-reply-quote is-deleted">
                <span className="message-reply-quote-text">{replySummary(reply)}</span>
            </div>
        )
    }
    return (
        <button
            type="button"
            className="message-reply-quote"
            title={t('Go to message')}
            aria-busy={isLoading || undefined}
            onClick={() => onGoToMessage(id)}
        >
            {!fromBlocked && <span className="message-reply-quote-label">{t('Reply to @')}{reply.author?.username ?? t('Unknown')}</span>}
            <span className="message-reply-quote-text">{fromBlocked ? blockedMessageText() : replySummary(reply)}</span>
        </button>
    )
}
