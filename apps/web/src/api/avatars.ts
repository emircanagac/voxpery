import { getApiBase } from './client'
import { getImageProxyGrant } from './imageProxyGrant'

/** Lists return uploaded avatars as this API path instead of inline data URLs. */
const STORED_AVATAR_PATH_PREFIX = '/api/images/users/'

function safeOrigin(value: string): string | null {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

function resolveExternalImageUrl(rawUrl: string, proxyPath: '/api/images/avatar' | '/api/images/remote', grant: string | null): string {
  const apiBase = getApiBase()
  const apiOrigin = safeOrigin(apiBase)
  const imageOrigin = safeOrigin(rawUrl)
  const pageOrigin = typeof window === 'undefined' ? null : window.location.origin

  if (imageOrigin && (imageOrigin === apiOrigin || imageOrigin === pageOrigin)) {
    return rawUrl
  }

  const url = `${apiBase}${proxyPath}?url=${encodeURIComponent(rawUrl)}`
  return grant ? `${url}&grant=${encodeURIComponent(grant)}` : url
}

function resolveImageUrl(
  rawUrl: string | null | undefined,
  proxyPath: '/api/images/avatar' | '/api/images/remote',
  grant?: string | null,
): string | null {
  const url = rawUrl?.trim()
  if (!url) return null

  const lower = url.toLowerCase()
  if (lower.startsWith('data:image/') || lower.startsWith('blob:')) return url
  if (url.startsWith(STORED_AVATAR_PATH_PREFIX)) {
    // Uploaded avatars the API serves itself; desktop pages load them from the API origin.
    const grant = getImageProxyGrant()
    const resolved = `${getApiBase()}${url}`
    return grant ? `${resolved}${resolved.includes('?') ? '&' : '?'}grant=${encodeURIComponent(grant)}` : resolved
  }
  if (!lower.startsWith('http://') && !lower.startsWith('https://')) return url

  return resolveExternalImageUrl(url, proxyPath, grant || getImageProxyGrant())
}

/** The server ends the version of an uploaded photo that moves (a GIF) with `-gif`. */
export function isAnimatedAvatarUrl(rawUrl?: string | null): boolean {
  return !!rawUrl && rawUrl.startsWith(STORED_AVATAR_PATH_PREFIX) && /[?&]v=[^&]+-gif(&|$)/.test(rawUrl)
}

/** A photo that moves is its first frame unless `animated` asks for all of it. */
export function resolveAvatarUrl(rawUrl?: string | null, { animated = false } = {}): string | null {
  return resolveImageUrl(isAnimatedAvatarUrl(rawUrl) && !animated ? `${rawUrl}&still=1` : rawUrl, '/api/images/avatar')
}

export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Could not load this image'))
    reader.readAsDataURL(file)
  })
}

/**
 * What the profile update accepts to bring this photo or banner back once it has been replaced: the
 * server deletes the old file, so its content has to be read first. `null` when it cannot be read.
 */
export async function readProfileImage(rawUrl?: string | null): Promise<string | null> {
  if (!rawUrl || !rawUrl.startsWith(STORED_AVATAR_PATH_PREFIX)) return rawUrl || null
  try {
    const response = await fetch(resolveAvatarUrl(rawUrl, { animated: true })!, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) return null
    return await readAsDataUrl(await response.blob())
  } catch {
    return null
  }
}

/** `grant` overrides the session grant, e.g. the icon grant of an invite preview shown before sign-in. */
export function resolveRemoteImageUrl(rawUrl?: string | null, grant?: string | null): string | null {
  return resolveImageUrl(rawUrl, '/api/images/remote', grant)
}

export const resolveServerIconUrl = resolveRemoteImageUrl
export const resolveInlineMediaUrl = resolveRemoteImageUrl
