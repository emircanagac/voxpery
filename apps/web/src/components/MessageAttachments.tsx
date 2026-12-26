import { t } from '../i18n'
import type { Attachment } from '../types'
import { useAttachmentImage } from '../hooks/useAttachmentImage'
import { playableKind } from '../mediaPlayback'
import AttachmentFileRow from './AttachmentFileRow'
import AttachmentPlayer from './AttachmentPlayer'
import { attachmentImageDisplaySize, getAttachmentIdentity, isImageAttachment } from './chatAttachmentCache'
import type { OpenImage } from './ImageGallery'

/** The files of a message: pictures side by side, every other file in a row of its own. */
export default function MessageAttachments({ messageId, attachments, onOpenImage }: {
    messageId: string
    attachments?: Attachment[]
    onOpenImage: (image: OpenImage) => void
}) {
    if (!Array.isArray(attachments) || attachments.length === 0) return null
    return (
        <div className="dm-attachments">
            {attachments.map((attachment, index) => {
                const key = `${getAttachmentIdentity(attachment)}-${index}`
                if (isImageAttachment(attachment)) {
                    return <ImageAttachment key={key} attachment={attachment} index={index} onOpen={() => onOpenImage({ messageId, index })} />
                }
                const media = playableKind(attachment)
                return (
                    <div key={key} className="attachment-row">
                        {media
                            ? <AttachmentPlayer attachment={attachment} kind={media} />
                            : <FileCard attachment={attachment} name={attachment.name || t('Attachment {{value}}', { value: index + 1 })} />}
                    </div>
                )
            })}
        </div>
    )
}

function FileCard({ attachment, name, note }: { attachment: Attachment; name: string; note?: string }) {
    return (
        <div className="attachment-card" role="group" aria-label={name}>
            <AttachmentFileRow attachment={attachment} name={name} note={note} />
        </div>
    )
}

function ImageAttachment({ attachment, index, onOpen }: { attachment: Attachment; index: number; onOpen: () => void }) {
    const { src, decoded, failed, size, handleImageLoad, handleImageLoadError } = useAttachmentImage(attachment)
    // A known size reserves the image's final box before it is fetched or decoded, so the
    // conversation around it does not move when it appears.
    const box = size && {
        width: `${attachmentImageDisplaySize(size).width}px`,
        height: 'auto',
        maxWidth: '100%',
        aspectRatio: `${size.width} / ${size.height}`,
    }
    if (failed) {
        return (
            <div className="attachment-row">
                <FileCard
                    attachment={attachment}
                    name={attachment.name || t('Image attachment {{value}}', { value: index + 1 })}
                    note={t('Image preview could not be loaded')}
                />
            </div>
        )
    }
    if (!src || !decoded) {
        return (
            <span
                className="chat-image-link chat-image-preview-trigger chat-image-preview-trigger--pending"
                style={box ?? undefined}
                aria-hidden="true"
            />
        )
    }
    const alt = attachment.name || t('Attachment {{number}}', { number: index + 1 })
    return (
        <button
            type="button"
            className="chat-image-link chat-image-preview-trigger"
            onClick={onOpen}
            aria-label={t('Preview {{alt}}', { alt })}
        >
            <img
                src={src}
                alt=""
                className="chat-image-attachment"
                style={box ?? undefined}
                loading="eager"
                decoding="async"
                onLoad={(event) => handleImageLoad(event.currentTarget)}
                onError={handleImageLoadError}
            />
        </button>
    )
}
