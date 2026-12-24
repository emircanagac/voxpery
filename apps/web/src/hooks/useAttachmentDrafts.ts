import { useCallback, useEffect, useState } from 'react'
import { attachmentApi } from '../api'
import { getMaxChatAttachmentMb, MAX_CHAT_ATTACHMENT_BYTES } from '../attachments'
import {
  applyUploadedDraftAttachments,
  createUploadingDraftAttachments,
  markDraftAttachmentsFailed,
  setDraftAttachmentUploading,
  type DraftAttachmentItem,
} from '../draftAttachments'
import { t } from '../i18n'
import { useToastStore } from '../stores/toast'

const MAX_ATTACHMENTS = 4
const NO_ATTACHMENTS: DraftAttachmentItem[] = []

/**
 * The files added to unsent messages, kept per conversation like the text drafts. An upload
 * continues while another conversation is open and finishes in the one it was added to.
 */
export function useAttachmentDrafts(userId: string | null | undefined, conversationId: string | null, token: string | null) {
  const pushToast = useToastStore((state) => state.pushToast)
  const [drafts, setDrafts] = useState<Record<string, DraftAttachmentItem[]>>({})
  const attachments = (conversationId && drafts[conversationId]) || NO_ATTACHMENTS

  useEffect(() => setDrafts({}), [userId])

  const update = useCallback((id: string, change: (items: DraftAttachmentItem[]) => DraftAttachmentItem[]) => {
    setDrafts(({ [id]: current = NO_ATTACHMENTS, ...others }) => {
      const next = change(current)
      return next.length > 0 ? { ...others, [id]: next } : others
    })
  }, [])

  const upload = useCallback(async (id: string, localIds: string[], files: File[]) => {
    try {
      const uploaded = await attachmentApi.uploadFiles(files, token)
      if (uploaded.length === 0) throw new Error(t('Could not upload attachment(s).'))
      update(id, (items) => applyUploadedDraftAttachments(items, localIds, uploaded))
    } catch (err) {
      update(id, (items) => markDraftAttachmentsFailed(items, localIds, t('Upload failed')))
      pushToast({
        level: 'error',
        title: t('Upload failed'),
        message: err instanceof Error ? err.message : t('Could not upload attachment(s).'),
      })
    }
  }, [pushToast, token, update])

  const add = async (files: FileList | null) => {
    if (!files || !conversationId) return
    const reject = (message: string) => pushToast({ level: 'error', title: t('Upload blocked'), message })
    const incoming = Array.from(files)
    const remainingSlots = Math.max(0, MAX_ATTACHMENTS - attachments.length)
    if (incoming.length > remainingSlots) reject(t('Maximum 4 attachments per message.'))
    const fitting = incoming.slice(0, remainingSlots)
    const oversized = fitting.filter((file) => file.size > MAX_CHAT_ATTACHMENT_BYTES)
    if (oversized.length > 0) {
      reject(t('Maximum {{maxMb}} MB per file. Too large: {{join}}', {
        maxMb: getMaxChatAttachmentMb(),
        join: oversized.map((file) => file.name).join(', '),
      }))
    }
    const allowed = fitting.filter((file) => file.size <= MAX_CHAT_ATTACHMENT_BYTES)
    if (allowed.length === 0) return
    const pending = createUploadingDraftAttachments(allowed)
    update(conversationId, (items) => [...items, ...pending].slice(0, MAX_ATTACHMENTS))
    await upload(conversationId, pending.map((attachment) => attachment.localId), allowed)
  }

  const retry = async (localId: string) => {
    const file = attachments.find((attachment) => attachment.localId === localId)?.file
    if (!file || !conversationId) return
    update(conversationId, (items) => setDraftAttachmentUploading(items, localId))
    await upload(conversationId, [localId], [file])
  }

  const remove = (index: number) => {
    if (conversationId) update(conversationId, (items) => items.filter((_, i) => i !== index))
  }

  const clear = useCallback((id: string) => update(id, () => NO_ATTACHMENTS), [update])

  return { attachments, add, retry, remove, clear }
}

export type AttachmentDrafts = ReturnType<typeof useAttachmentDrafts>
