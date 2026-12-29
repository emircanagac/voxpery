import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Copy, Download, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { Message } from '../api'
import { copyAttachmentImage, imageCopySupported } from '../copyImage'
import { fileSize } from '../fileSize'
import { downloadStateText, useAttachmentDownload } from '../hooks/useAttachmentDownload'
import { useAttachmentImage } from '../hooks/useAttachmentImage'
import { useBackLayers } from '../hooks/useBackLayers'
import { useDialogFocus } from '../hooks/useDialogFocus'
import { useImageZoom } from '../hooks/useImageZoom'
import { t } from '../i18n'
import { messagePreviewText } from '../replyPreview'
import { useAuthStore } from '../stores/auth'
import type { Attachment } from '../types'
import { isImageAttachment } from './chatAttachmentCache'
import { extractEmbeddedMediaMarkdown } from './chatMessageLayout'
import PersonAvatar from './PersonAvatar'

export type OpenImage = { messageId: string; index: number }
type GalleryMessage = Pick<Message, 'id' | 'content' | 'created_at' | 'author' | 'attachments'>
type GalleryImage = OpenImage & { message: GalleryMessage; attachment: Attachment }

const SWIPE_MIN_PX = 50

function imagesOf(messages: GalleryMessage[]): GalleryImage[] {
  return messages.flatMap((message) => (Array.isArray(message.attachments) ? message.attachments : []).flatMap((attachment, index) => (
    isImageAttachment(attachment) ? [{ messageId: message.id, index, message, attachment }] : []
  )))
}

/** Shows the picture `opened` of `messages` in full size, and goes from one to the next; nothing while it is null. */
export default function ImageGallery({ messages, opened, onOpen, place, formatDate }: {
  messages: GalleryMessage[]
  opened: OpenImage | null
  onOpen: (image: OpenImage | null) => void
  /** Where the messages are, such as "#clips"; none in a conversation of two. */
  place?: string
  formatDate: (value: string) => string
}) {
  const images = useMemo(() => (opened ? imagesOf(messages) : []), [messages, opened])
  const position = images.findIndex((image) => image.messageId === opened?.messageId && image.index === opened.index)
  const gone = !!opened && position < 0
  const close = useCallback(() => onOpen(null), [onOpen])
  // The message with the open picture was deleted, or another conversation was opened.
  useEffect(() => {
    if (gone) close()
  }, [close, gone])
  return position < 0 ? null : createPortal(
    <ImageViewer images={images} position={position} place={place} formatDate={formatDate} onOpen={onOpen} onClose={close} />,
    document.body,
  )
}

function ImageViewer({ images, position, place, formatDate, onOpen, onClose }: {
  images: GalleryImage[]
  position: number
  place?: string
  formatDate: (value: string) => string
  onOpen: (image: OpenImage) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  useDialogFocus(dialogRef, true)
  useBackLayers(1, onClose)
  const image = images[position]
  const previous = images[position - 1]
  const next = images[position + 1]
  const { message, attachment } = image
  const { src, failed, size, handleImageLoad, handleImageLoadError } = useAttachmentImage(attachment)
  const name = attachment.name || t('Attachment {{number}}', { number: image.index + 1 })
  const { zoomed, toggle: toggleZoom, stageRef, imageProps } = useImageZoom(`${image.messageId}-${image.index}`)
  const caption = messagePreviewText(extractEmbeddedMediaMarkdown(message.content).text, 400)

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const target = event.key === 'ArrowLeft' ? previous : event.key === 'ArrowRight' ? next : undefined
      if (!target) return
      event.preventDefault()
      onOpen(target)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [next, onClose, onOpen, previous])

  const onTouchStart = (event: TouchEvent) => {
    // Two fingers zoom, and in a zoomed page one finger moves the picture.
    const single = event.touches.length === 1 && (window.visualViewport?.scale ?? 1) <= 1.01
    touch.current = single ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null
  }
  const onTouchEnd = (event: TouchEvent) => {
    const start = touch.current
    touch.current = null
    if (!start) return
    const x = event.changedTouches[0].clientX - start.x
    const y = event.changedTouches[0].clientY - start.y
    if (Math.abs(x) < SWIPE_MIN_PX || Math.abs(x) < Math.abs(y) * 1.5) return
    const target = x > 0 ? previous : next
    if (target) onOpen(target)
  }

  const step = (target: GalleryImage | undefined, direction: 'previous' | 'next') => images.length > 1 && (
    <button
      type="button"
      className={`chat-image-preview-step is-${direction}`}
      aria-label={direction === 'previous' ? t('Previous image') : t('Next image')}
      aria-disabled={!target}
      onClick={() => target && onOpen(target)}
    >
      {direction === 'previous' ? <ChevronLeft size={22} aria-hidden="true" /> : <ChevronRight size={22} aria-hidden="true" />}
    </button>
  )

  return (
    <div className="chat-image-preview-backdrop" ref={dialogRef} role="dialog" aria-modal="true" aria-label={name} tabIndex={-1}>
      <div className="chat-image-preview-modal">
        <div className="chat-image-preview-toolbar">
          <PersonAvatar username={message.author.username} avatarUrl={message.author.avatar_url} />
          <div className="chat-image-preview-about">
            <span className="chat-image-preview-from">
              <strong>{message.author.username}</strong>
              {place && <span className="chat-image-preview-place">{t('in {{place}}', { place })}</span>}
              <time dateTime={message.created_at}>{formatDate(message.created_at)}</time>
            </span>
            <span className="chat-image-preview-title">
              <span className="chat-image-preview-name" title={name}>{name}</span>
              {size && <span>{`${size.width} × ${size.height}`}</span>}
              {!!attachment.size && <span>{fileSize(attachment.size)}</span>}
            </span>
          </div>
          {images.length > 1 && (
            <span className="chat-image-preview-count" aria-live="polite">
              {t('{{number}} of {{count}}', { number: position + 1, count: images.length })}
            </span>
          )}
          {src && !failed && (
            <button
              type="button"
              className="chat-image-preview-action chat-image-preview-zoom"
              aria-label={t('Zoom in')}
              aria-pressed={zoomed}
              title={zoomed ? t('Fit to the window (0)') : t('Zoom in (+)')}
              onClick={() => toggleZoom()}
            >
              {zoomed ? <ZoomOut size={16} aria-hidden="true" /> : <ZoomIn size={16} aria-hidden="true" />}
            </button>
          )}
          <ImageActions key={`${image.messageId}-${image.index}`} attachment={attachment} />
          <button type="button" className="chat-image-preview-close" onClick={onClose} aria-label={t('Close image preview')} title={t('Close')} data-first-focus>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div
          ref={stageRef}
          className={`chat-image-preview-stage${zoomed ? ' is-zoomed' : ''}`}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose()
          }}
        >
          {failed ? (
            <p className="chat-image-preview-failed" role="status">{t('Image preview could not be loaded')}</p>
          ) : src && (
            <img
              key={src}
              src={src}
              alt={name}
              className="chat-image-preview-image"
              draggable={false}
              {...imageProps}
              onLoad={(event) => handleImageLoad(event.currentTarget)}
              onError={handleImageLoadError}
            />
          )}
          {step(previous, 'previous')}
          {step(next, 'next')}
        </div>
        {caption && <p className="chat-image-preview-caption">{caption}</p>}
      </div>
    </div>
  )
}

function ImageActions({ attachment }: { attachment: Attachment }) {
  const token = useAuthStore((s) => s.token)
  const { downloadState, startDownload } = useAttachmentDownload(attachment)
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null)
  const copy = async () => {
    setCopied(null)
    try {
      await copyAttachmentImage(attachment, token)
      setCopied('copied')
    } catch {
      setCopied('failed')
    }
  }
  const status = copied === 'copied' ? t('Image copied') : copied === 'failed' ? t('Could not copy the image.') : downloadStateText(downloadState)
  return (
    <>
      <span className="chat-image-preview-status" role="status">{status}</span>
      {imageCopySupported() && (
        <button type="button" className="chat-image-preview-action" onClick={() => void copy()} aria-label={t('Copy image')}>
          <Copy size={16} aria-hidden="true" />
          <span>{t('Copy')}</span>
        </button>
      )}
      <button
        type="button"
        className="chat-image-preview-action"
        aria-disabled={downloadState === 'loading'}
        aria-label={t('Download image')}
        onClick={() => {
          setCopied(null)
          void startDownload()
        }}
      >
        <Download size={16} aria-hidden="true" />
        <span>{t('Download')}</span>
      </button>
    </>
  )
}
