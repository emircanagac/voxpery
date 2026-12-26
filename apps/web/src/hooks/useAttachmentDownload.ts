import { useEffect, useRef, useState } from 'react'
import { resolveAttachmentUrl } from '../api'
import { t } from '../i18n'
import { useAuthStore } from '../stores/auth'
import type { Attachment } from '../types'

type DownloadState = 'idle' | 'loading' | 'started' | 'error'

export function downloadStateText(state: DownloadState): string | null {
    switch (state) {
        case 'loading': return t('Preparing download...')
        case 'started': return t('Download started')
        case 'error': return t('Download failed. Click to retry.')
        default: return null
    }
}

/** Saves an attachment under its own name; pressing again within two seconds starts nothing. */
export function useAttachmentDownload(attachment: Attachment) {
    const token = useAuthStore((s) => s.token)
    const [downloadState, setDownloadState] = useState<DownloadState>('idle')
    const downloadBusyRef = useRef(false)
    const downloadCooldownRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => () => {
        if (downloadCooldownRef.current) clearTimeout(downloadCooldownRef.current)
    }, [])

    const startDownload = async () => {
        if (downloadBusyRef.current) return
        downloadBusyRef.current = true
        if (downloadCooldownRef.current) clearTimeout(downloadCooldownRef.current)
        setDownloadState('loading')
        try {
            const url = await resolveAttachmentUrl(attachment.url, token ?? null, {
                forceAuthenticatedFetch: true,
                fallbackMimeType: attachment.type,
                attachmentId: attachment.id,
            })
            const link = document.createElement('a')
            link.href = url
            link.download = attachment.name || 'attachment'
            document.body.appendChild(link)
            link.click()
            link.remove()
            if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 60_000)
            setDownloadState('started')
            downloadCooldownRef.current = setTimeout(() => {
                downloadBusyRef.current = false
                // Read by now; the size of the file comes back.
                downloadCooldownRef.current = setTimeout(() => setDownloadState('idle'), 3000)
            }, 2000)
        } catch {
            downloadBusyRef.current = false
            setDownloadState('error')
        }
    }

    return { downloadState, startDownload }
}
