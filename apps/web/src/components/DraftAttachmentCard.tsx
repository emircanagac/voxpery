import { t } from '../i18n'
import { useEffect, useState } from 'react'
import { Check, CircleAlert, LoaderCircle, RotateCcw, X } from 'lucide-react'
import { resolveAttachmentUrl } from '../api'
import type { DraftAttachmentItem } from '../draftAttachments'
import { fileSize } from '../fileSize'
import { useAuthStore } from '../stores/auth'
import { AttachmentFileIcon } from './AttachmentFileRow'

type Props = {
  attachment: DraftAttachmentItem
  onRemove: () => void
  onRetry?: () => void
}

const previewTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

export default function DraftAttachmentCard({ attachment, onRemove, onRetry }: Props) {
  const { file, name, size, type, url, uploadStatus, uploadError, refused, metadataRemains } = attachment
  const token = useAuthStore(state => state.token)
  const canPreview = previewTypes.has(type.toLowerCase())
  const [preview, setPreview] = useState<string | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)

  useEffect(() => {
    let active = true
    let ownedUrl: string | null = null
    setPreview(null)
    setPreviewFailed(false)
    if (canPreview) {
      if (file) {
        ownedUrl = URL.createObjectURL(file)
        setPreview(ownedUrl)
      } else if (url) {
        // Uploaded previews use the existing authenticated desktop resolver.
        void resolveAttachmentUrl(url, token ?? null, { fallbackMimeType: type }).then(resolved => {
          if (resolved.startsWith('blob:')) ownedUrl = resolved
          if (active) setPreview(resolved)
          else if (ownedUrl) URL.revokeObjectURL(ownedUrl)
        }).catch(() => { if (active) setPreviewFailed(true) })
      }
    }
    return () => {
      active = false
      if (ownedUrl) URL.revokeObjectURL(ownedUrl)
    }
  }, [canPreview, file, token, type, url])

  const uploading = uploadStatus === 'uploading'
  const failed = uploadStatus === 'failed'

  return (
    <div className={`dm-draft-attachment is-${uploadStatus}`} role="group" aria-label={t('Attachment {{name}}', { name })}>
      <div className="dm-draft-attachment-preview">
        {preview && !previewFailed
          ? <img src={preview} alt={t('Preview of {{name}}', { name })} draggable={false} onError={() => setPreviewFailed(true)} />
          : <AttachmentFileIcon type={type} name={name} size={36} />}
      </div>
      <div className="dm-draft-attachment-controls">
        {failed && onRetry && !refused && <button type="button" onClick={onRetry} aria-label={t('Retry upload of {{name}}', { name })} title={t('Retry upload')}><RotateCcw size={16} aria-hidden="true" /></button>}
        <button type="button" onClick={onRemove} aria-label={t('Remove attachment {{name}}', { name })} title={t('Remove attachment')}><X size={16} aria-hidden="true" /></button>
      </div>
      <div className="dm-draft-attachment-meta">
        <span className="dm-draft-attachment-name" title={name}>{name}</span>
        <span className="dm-draft-attachment-size">{fileSize(size)}</span>
        <span className="dm-draft-attachment-state" role="status">
          {uploading ? <LoaderCircle size={14} className="dm-draft-attachment-spinner" aria-hidden="true" />
            : failed ? <CircleAlert size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          {uploading ? t('Uploading...') : failed ? (refused ? t('Cannot be sent') : t('Upload failed')) : t('Ready to send')}
        </span>
        {failed && <span className="dm-draft-attachment-error" title={uploadError}>{uploadError && uploadError !== t('Upload failed') ? uploadError : t('Remove this file or retry the upload.')}</span>}
        {uploadStatus === 'uploaded' && metadataRemains && (
          <span className="dm-draft-attachment-note" role="note">{t('May still contain where and with what it was recorded.')}</span>
        )}
      </div>
      {uploading && <div className="dm-draft-attachment-progress" role="progressbar" aria-label={t('Uploading {{name}}', { name })}><span /></div>}
    </div>
  )
}
