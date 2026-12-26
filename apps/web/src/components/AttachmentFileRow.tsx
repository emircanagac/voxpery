import { Download, FileArchive, FileCode, FileImage, FileMusic, FileSpreadsheet, FileText, Film, LoaderCircle } from 'lucide-react'
import { isImageAttachment } from './chatAttachmentCache'
import { fileExtension, fileSize } from '../fileSize'
import { downloadStateText, useAttachmentDownload } from '../hooks/useAttachmentDownload'
import { t } from '../i18n'
import type { Attachment } from '../types'

export function AttachmentFileIcon({ type = '', name = '', size }: { type?: string; name?: string; size: number }) {
  const Icon = isImageAttachment({ url: '', type, name }) ? FileImage
    : type.startsWith('video/') ? Film
      : type.startsWith('audio/') ? FileMusic
        : /zip|compressed|archive|x-(7z|rar|tar)/i.test(type) ? FileArchive
          : /spreadsheet|excel|csv/i.test(type) ? FileSpreadsheet
            : /json|xml|yaml|css|javascript|x-(sh|python)/i.test(type.replace('openxmlformats', '')) ? FileCode
              : FileText
  return <Icon size={size} aria-hidden="true" />
}

/** A file of a message: what it is, how large, and the button that saves it. `note` stands in place of the size. */
export default function AttachmentFileRow({ attachment, name, note }: { attachment: Attachment; name: string; note?: string }) {
  const { downloadState, startDownload } = useAttachmentDownload(attachment)
  const details = [fileExtension(name), attachment.size ? fileSize(attachment.size) : ''].filter(Boolean).join(' · ')
  return (
    <div className="attachment-file">
      <span className="attachment-file__icon">
        <AttachmentFileIcon type={attachment.type} name={name} size={20} />
      </span>
      <span className="attachment-file__text">
        <span className="attachment-file__name" title={name}>{name}</span>
        <span className="attachment-file__detail" role="status">{downloadStateText(downloadState) ?? note ?? details}</span>
      </span>
      <button
        type="button"
        className="attachment-file__download"
        aria-label={t('Download {{name}}', { name })}
        title={t('Download')}
        aria-disabled={downloadState === 'loading'}
        onClick={() => void startDownload()}
      >
        {downloadState === 'loading' ? <LoaderCircle className="is-spinning" size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
        <span className="attachment-file__download-label">{t('Download')}</span>
      </button>
    </div>
  )
}
