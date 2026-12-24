import { useState, type MouseEvent } from 'react'
import { Globe, X } from 'lucide-react'
import { resolveInlineMediaUrl } from '../api'
import { t } from '../i18n'
import { useLinkPreviewPreference } from '../linkPreviewPreference'
import type { LinkPreview } from '../types'

/** Pictures that did not load stay hidden when their row is drawn again. */
const failedImages = new Set<string>()

function LinkPreviewCard({
  preview,
  onOpen,
}: {
  preview: LinkPreview
  onOpen: (link: string, trigger: HTMLElement) => void
}) {
  const imageUrl = preview.image_url ? resolveInlineMediaUrl(preview.image_url) : null
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const showImage = !!imageUrl && failedUrl !== imageUrl && !failedImages.has(imageUrl)
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    onOpen(preview.url, event.currentTarget)
  }
  return (
    <a
      className="link-preview-card"
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      draggable={false}
      onClick={open}
    >
      <span className="link-preview-text">
        <span className="link-preview-host">
          <Globe size={12} aria-hidden />
          <span>{preview.host}</span>
        </span>
        <span className="link-preview-title">{preview.title}</span>
        {preview.description && <span className="link-preview-description">{preview.description}</span>}
      </span>
      {showImage && (
        <img
          className="link-preview-image"
          src={imageUrl}
          alt=""
          width={92}
          height={92}
          draggable={false}
          decoding="async"
          onError={() => {
            failedImages.add(imageUrl)
            setFailedUrl(imageUrl)
          }}
        />
      )}
    </a>
  )
}

/** Cards of the pages a message links to; its author can take them off for everyone. */
export default function LinkPreviewCards({
  previews,
  onOpen,
  onRemove,
}: {
  previews: LinkPreview[] | undefined
  onOpen: (link: string, trigger: HTMLElement) => void
  onRemove?: () => void
}) {
  const show = useLinkPreviewPreference((s) => s.showLinkPreviews)
  if (!show || !previews?.length) return null
  return (
    <div className="link-previews">
      <div className="link-preview-list">
        {previews.map((preview) => <LinkPreviewCard key={preview.url} preview={preview} onOpen={onOpen} />)}
      </div>
      {onRemove && (
        <button
          type="button"
          className="link-previews-remove"
          title={t('Remove link previews')}
          aria-label={t('Remove link previews')}
          onClick={onRemove}
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}
