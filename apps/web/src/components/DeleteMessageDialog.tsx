import { useState } from 'react'
import { Info, Trash2 } from 'lucide-react'
import type { MessageWithAuthor } from '../api'
import { useReadableTextColor } from '../hooks/useReadableTextColor'
import { formatDateTime, formatTime } from '../dateFormat'
import { useAttachmentImage } from '../hooks/useAttachmentImage'
import { t } from '../i18n'
import { messagePreviewText } from '../replyPreview'
import type { Attachment } from '../types'
import { AttachmentFileIcon } from './AttachmentFileRow'
import { isImageAttachment } from './chatAttachmentCache'
import FormDialog, { DialogNote } from './FormDialog'
import PersonAvatar from './PersonAvatar'

const SHOWN_FILES = 3

function writtenAt(value: string): string {
  return new Date(value).toDateString() === new Date().toDateString()
    ? t('Today at {{time}}', { time: formatTime(value) })
    : formatDateTime(value)
}

function MessagePicture({ attachment, name }: { attachment: Attachment; name: string }) {
  const { src, failed, handleImageLoad, handleImageLoadError } = useAttachmentImage(attachment)
  if (failed) return <MessageFile attachment={attachment} name={name} />
  return (
    <span className="deleted-message__picture">
      {src && <img src={src} alt={name} onLoad={(event) => handleImageLoad(event.currentTarget)} onError={handleImageLoadError} />}
    </span>
  )
}

function MessageFile({ attachment, name }: { attachment: Attachment; name: string }) {
  return (
    <span className="deleted-message__file">
      <AttachmentFileIcon type={attachment.type} name={name} size={16} />
      <span>{name}</span>
    </span>
  )
}

/** Asks before a message goes, in a channel as in a direct message, and shows which one it is. */
export default function DeleteMessageDialog({ message, onDelete, onClose }: {
  message: MessageWithAuthor
  /** Rejects when the server refuses; the window then stays open and says why. */
  onDelete: (messageId: string) => Promise<void>
  onClose: () => void
}) {
  const readableTextColor = useReadableTextColor()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { author } = message
  const files = message.attachments ?? []
  const text = messagePreviewText(message.content, 400)

  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      await onDelete(message.id)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? t(cause.message) : t('Could not delete message'))
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title={t('Delete this message?')}
      tone="danger"
      submitIcon={<Trash2 size={16} aria-hidden="true" />}
      submitLabel={t('Delete message')}
      cancelLabel={t('Keep it')}
      busy={busy}
      error={error}
      width={460}
      onSubmit={() => void remove()}
      onClose={onClose}
    >
      <div className="deleted-message">
        <PersonAvatar username={author.username} avatarUrl={author.avatar_url} />
        <div className="deleted-message__body">
          <p className="deleted-message__head">
            <strong style={author.role_color ? { color: readableTextColor(author.role_color) } : undefined}>{author.username}</strong>
            <time dateTime={message.created_at}>{writtenAt(message.created_at)}</time>
          </p>
          {text && <p className="deleted-message__text">{text}</p>}
          {files.length > 0 && (
            <div className="deleted-message__files">
              {files.slice(0, SHOWN_FILES).map((attachment, index) => {
                const name = attachment.name || t('Attachment')
                const Shown = isImageAttachment(attachment) ? MessagePicture : MessageFile
                return <Shown key={attachment.id ?? index} attachment={attachment} name={name} />
              })}
              {files.length > SHOWN_FILES && <span className="deleted-message__file">+{files.length - SHOWN_FILES}</span>}
            </div>
          )}
        </div>
      </div>
      <DialogNote icon={<Info size={16} aria-hidden="true" />}>{t('It is removed for everyone and cannot be brought back.')}</DialogNote>
    </FormDialog>
  )
}
