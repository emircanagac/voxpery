import type { UploadedAttachment } from './api'
import { createSecureId } from './secureId'

export type DraftAttachmentItem = {
  localId: string
  id?: string
  name: string
  url: string
  size: number
  type: string
  file?: File
  uploadStatus: 'uploading' | 'uploaded' | 'failed'
  uploadError?: string
  /** The server does not take this file; sending it again would change nothing. */
  refused?: boolean
  /** The file may still say where and with what it was made; shown before it is sent. */
  metadataRemains?: boolean
}

export function createUploadingDraftAttachments(files: File[]): DraftAttachmentItem[] {
  return files.map((file) => ({
    localId: createSecureId(),
    name: file.name,
    url: '',
    size: file.size,
    type: file.type || 'application/octet-stream',
    file,
    uploadStatus: 'uploading',
  }))
}

export function applyUploadedDraftAttachment(
  current: DraftAttachmentItem[],
  localId: string,
  uploadedItem: UploadedAttachment,
): DraftAttachmentItem[] {
  return current.map((item) => {
    if (item.localId !== localId) return item
    return {
      ...item,
      id: uploadedItem.id,
      name: uploadedItem.name || item.name || 'attachment',
      url: uploadedItem.url,
      size: typeof uploadedItem.size === 'number' ? uploadedItem.size : item.size,
      type: uploadedItem.type || item.type || 'application/octet-stream',
      // Keep the local preview until send/removal; an unlinked upload may not be readable yet.
      file: item.file,
      uploadStatus: 'uploaded',
      uploadError: undefined,
      metadataRemains: uploadedItem.metadata_remains === true,
    }
  })
}

export function markDraftAttachmentFailed(
  current: DraftAttachmentItem[],
  localId: string,
  error: string,
  refused: boolean,
): DraftAttachmentItem[] {
  return current.map((item) =>
    item.localId === localId
      ? {
          ...item,
          uploadStatus: 'failed',
          uploadError: error,
          refused,
        }
      : item,
  )
}

export function setDraftAttachmentUploading(
  current: DraftAttachmentItem[],
  localId: string,
): DraftAttachmentItem[] {
  return current.map((item) =>
    item.localId === localId
      ? {
          ...item,
          uploadStatus: 'uploading',
          uploadError: undefined,
        }
      : item,
  )
}

export function hasPendingDraftAttachments(items: DraftAttachmentItem[]): boolean {
  return items.some((item) => item.uploadStatus !== 'uploaded')
}

export function getUploadedDraftAttachments(items: DraftAttachmentItem[]) {
  return items
    .filter((item) => item.uploadStatus === 'uploaded')
    .map(({ id, name, url, size, type }) => ({ id, name, url, size, type }))
}
