import { useCallback, useEffect, useState } from 'react'
import { attachmentApi } from '../api'
import { apiErrorParts } from '../api/client'
import { getMaxChatAttachmentMb, MAX_CHAT_ATTACHMENT_BYTES } from '../attachments'
import {
  applyUploadedDraftAttachment,
  createUploadingDraftAttachments,
  markDraftAttachmentFailed,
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

  /** One request per file, one after another: a file that fails says so itself and holds back no other. */
  const upload = useCallback(async (id: string, items: DraftAttachmentItem[]) => {
    for (const { localId, file } of items) {
      if (!file) continue
      try {
        const uploaded = await attachmentApi.uploadFile(file, token)
        update(id, (current) => applyUploadedDraftAttachment(current, localId, uploaded))
      } catch (error) {
        const { message, code } = apiErrorParts(error)
        update(id, (current) => markDraftAttachmentFailed(
          current, localId, message ? t(message) : t('Upload failed'), code === 'ATTACHMENT_REFUSED',
        ))
      }
    }
  }, [token, update])

  const add = async (files: FileList | File[] | null) => {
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
    await upload(conversationId, pending)
  }

  const retry = async (localId: string) => {
    const attachment = attachments.find((item) => item.localId === localId)
    if (!attachment?.file || !conversationId) return
    update(conversationId, (items) => setDraftAttachmentUploading(items, localId))
    await upload(conversationId, [attachment])
  }

  const remove = (index: number) => {
    if (conversationId) update(conversationId, (items) => items.filter((_, i) => i !== index))
  }

  const clear = useCallback((id: string) => update(id, () => NO_ATTACHMENTS), [update])

  return { attachments, add, retry, remove, clear }
}

export type AttachmentDrafts = ReturnType<typeof useAttachmentDrafts>
