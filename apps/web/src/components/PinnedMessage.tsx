import { useState } from 'react'
import { ChevronRight, PinOff } from 'lucide-react'
import { t } from '../i18n'
import type { Message } from '../api'
import { useReadableTextColor } from '../hooks/useReadableTextColor'
import { messagePreviewText } from '../replyPreview'
import AvatarImage from './AvatarImage'
import BlockedMessages from './BlockedMessages'
import { extractEmbeddedMediaMarkdown } from './chatMessageLayout'
import InlineMediaImage from './InlineMediaImage'
import type { OpenImage } from './ImageGallery'
import MessageAttachments from './MessageAttachments'

/** One message in the pinned panel, laid out like a message of the conversation. */
export default function PinnedMessage({ message, folded, date, isLoading, disabled, onGoToMessage, onOpenImage, onUnpin }: {
    message: Message
    /** Written by someone the user blocked. */
    folded: boolean
    date: string
    /** The message is being loaded to go to it. */
    isLoading: boolean
    disabled: boolean
    onGoToMessage: () => void
    onOpenImage: (image: OpenImage) => void
    onUnpin?: () => void
}) {
    const readableTextColor = useReadableTextColor()
    const { author, attachments } = message
    const [shown, setShown] = useState(false)
    const { text, gifUrls } = extractEmbeddedMediaMarkdown(message.content)
    const preview = messagePreviewText(text, 400)
    return (
        <li className="chat-header-pinned-item">
            <span className="message-avatar" aria-hidden>
                {author.avatar_url?.trim()
                    ? <AvatarImage url={author.avatar_url} playOnHoverOf=".chat-header-pinned-item" />
                    : (author.username || '?').charAt(0).toUpperCase()}
            </span>
            <div className="chat-header-pinned-item-head">
                <span
                    className="chat-header-pinned-item-author"
                    style={author.role_color ? { color: readableTextColor(author.role_color) } : undefined}
                >
                    {author.username}
                </span>
                <span className="chat-header-pinned-item-date">{date}</span>
            </div>
            <div className="chat-header-pinned-item-actions">
                <button
                    type="button"
                    className="chat-header-pinned-goto"
                    title={t('Go to message')}
                    aria-label={t('Go to message')}
                    disabled={disabled}
                    aria-busy={isLoading}
                    onClick={onGoToMessage}
                >
                    <ChevronRight size={18} aria-hidden />
                </button>
                {onUnpin && (
                    <button type="button" className="chat-header-pinned-unpin" title={t('Unpin')} onClick={onUnpin}>
                        <PinOff size={15} />
                    </button>
                )}
            </div>
            <div className="chat-header-pinned-item-body">
                {folded && <BlockedMessages shown={shown} onToggle={() => setShown(!shown)} />}
                {(!folded || shown) && <>
                    {preview && <p className="chat-header-pinned-item-content">{preview}</p>}
                    {gifUrls.map((url, index) => (
                        <InlineMediaImage key={`${url}-${index}`} src={url} alt={t('GIF preview')} className="chat-inline-gif" />
                    ))}
                    <MessageAttachments messageId={message.id} attachments={attachments} onOpenImage={onOpenImage} />
                </>}
            </div>
        </li>
    )
}
