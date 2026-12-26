import { resolveAttachmentUrl } from './api'
import type { Attachment } from './types'

/** Browsers without the image clipboard, or a page that is not on HTTPS, have no "Copy" button. */
export function imageCopySupported(): boolean {
  return typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function'
}

async function pngOf(attachment: Attachment, token: string | null): Promise<Blob> {
  const url = await resolveAttachmentUrl(attachment.url, token, {
    forceAuthenticatedFetch: true,
    fallbackMimeType: attachment.type,
    attachmentId: attachment.id,
  })
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d')?.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The image could not be encoded'))), 'image/png')
    })
  } finally {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url)
  }
}

/** The clipboard takes only PNG. It is asked at once, with the picture to follow: Safari allows it only during the press. */
export function copyAttachmentImage(attachment: Attachment, token: string | null): Promise<void> {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': pngOf(attachment, token) })])
}
