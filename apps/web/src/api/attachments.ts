import { getSecureToken, isTauri } from '../secureStorage'
import { t } from '../i18n'
import { API_TRANSFER_TIMEOUT_MS, apiMultipartFetch, getApiBase } from './client'
import type { AuthToken, UploadedAttachment } from './contracts'

function isLoopbackAttachmentUrl(url: string): boolean {
    try {
        const parsed = new URL(url, typeof window === 'undefined' ? undefined : window.location.href)
        return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1'
    } catch {
        return false
    }
}

/** Credentials only ever go to this app's API; any other address is left to the browser. */
function isApiAttachmentUrl(url: string): boolean {
    try {
        const base = typeof window === 'undefined' ? undefined : window.location.href
        const { origin } = new URL(url, base)
        return origin === new URL(getApiBase(), base).origin
            || (typeof window !== 'undefined' && origin === window.location.origin)
    } catch {
        return false
    }
}

export async function resolveAttachmentUrl(
    url: string,
    token: string | null,
    options?: { forceAuthenticatedFetch?: boolean; fallbackMimeType?: string }
): Promise<string> {
    // Desktop production attachments need Bearer auth, while local desktop dev can
    // rely on the same localhost cookie path as the web app. In both cases we
    // resolve to a blob URL so the chat preview stays in-app.
    if (!isApiAttachmentUrl(url)) return url
    const isDesktop = isTauri()
    const shouldUseBrowserFetch = !isDesktop || isLoopbackAttachmentUrl(url)
    if (!isDesktop && !options?.forceAuthenticatedFetch) return url
    if (shouldUseBrowserFetch) {
        const headers: Record<string, string> = {}
        if (token) headers.Authorization = `Bearer ${token}`
        const res = await fetch(url, {
            method: 'GET',
            headers,
            credentials: 'include',
        })
        if (!res.ok) {
            throw new Error(`Attachment request failed with HTTP ${res.status}`)
        }
        const blob = new Blob([await res.arrayBuffer()], {
            type: res.headers.get('content-type') || options?.fallbackMimeType || 'application/octet-stream',
        })
        return URL.createObjectURL(blob)
    }
    const desktopToken = token ?? await getSecureToken()
    if (!desktopToken) return url
    const res = await (await import('@tauri-apps/plugin-http')).fetch(url, {
        method: 'GET',
        headers: {
            Authorization: `Bearer ${desktopToken}`,
        },
        timeout: 60,
    } as RequestInit & { timeout?: number })
    if (!res.ok) {
        throw new Error(`Attachment request failed with HTTP ${res.status}`)
    }
    const blob = new Blob([await res.arrayBuffer()], {
        type: res.headers.get('content-type') || options?.fallbackMimeType || 'application/octet-stream',
    })
    return URL.createObjectURL(blob)
}

/** The slowest upload that still finishes, about 0.5 Mbit/s. */
const MIN_UPLOAD_BYTES_PER_MS = 64
/** The server's malware scanner may take this long to answer (`ATTACHMENTS_CLAMAV_TIMEOUT_MS`). */
const SCAN_WAIT_MS = 90_000

export const attachmentApi = {
    uploadFile: async (file: File, token: AuthToken): Promise<UploadedAttachment> => {
        const form = new FormData()
        form.append('files', file, file.name)
        const timeoutMs = API_TRANSFER_TIMEOUT_MS + SCAN_WAIT_MS + file.size / MIN_UPLOAD_BYTES_PER_MS
        const [uploaded] = await apiMultipartFetch<UploadedAttachment[]>('/api/attachments/upload', form, token, timeoutMs)
        if (!uploaded) throw new Error(t('Could not upload attachment(s).'))
        return uploaded
    },
}
