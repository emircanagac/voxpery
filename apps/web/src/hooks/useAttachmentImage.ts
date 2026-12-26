import { useEffect, useRef, useState } from 'react'
import { resolveAttachmentUrl } from '../api'
import { attachmentResolutionCache, decodeAttachmentImage, decodedAttachmentImageCache, defaultAttachmentResolution, getAttachmentImageSize, getAttachmentImageSizeKey, getAttachmentResolutionCacheKey, rememberAttachmentImageSize, rememberAttachmentResolution, rememberDecodedAttachmentImage, type AttachmentResolutionState } from '../components/chatAttachmentCache'
import { useAuthStore } from '../stores/auth'
import type { Attachment } from '../types'

/** The address, the size and the state of a message's picture; the chat and the picture viewer share what was loaded. */
export function useAttachmentImage(attachment: Attachment) {
    const token = useAuthStore((s) => s.token)
    const userId = useAuthStore((s) => s.user?.id ?? null)
    const fallbackInFlightRef = useRef(false)
    const cacheKey = getAttachmentResolutionCacheKey(attachment, token ?? null, userId)
    const [resolution, setResolution] = useState<AttachmentResolutionState>(() => (
        attachmentResolutionCache.get(cacheKey) ?? defaultAttachmentResolution(attachment.url, cacheKey)
    ))
    const currentResolution = resolution.cacheKey === cacheKey
        ? resolution
        : attachmentResolutionCache.get(cacheKey) ?? defaultAttachmentResolution(attachment.url, cacheKey)
    const imageSizeKey = getAttachmentImageSizeKey(attachment)
    const imageSize = getAttachmentImageSize(imageSizeKey)
    const [imageDecoded, setImageDecoded] = useState(() => (
        currentResolution.resolved && decodedAttachmentImageCache.has(currentResolution.resolvedUrl)
    ))

    useEffect(() => {
        let cancelled = false
        const cached = attachmentResolutionCache.get(cacheKey)
        if (cached && (!cached.loadFailed || cached.sourceUrl === attachment.url)) {
            setResolution(cached)
            return () => {
                cancelled = true
            }
        }

        resolveAttachmentUrl(attachment.url, token ?? null, {
            fallbackMimeType: attachment.type,
            attachmentId: attachment.id,
        })
            .then((nextUrl) => {
                if (cancelled) {
                    if (nextUrl.startsWith('blob:')) URL.revokeObjectURL(nextUrl)
                    return
                }
                const nextResolution = {
                    cacheKey,
                    sourceUrl: attachment.url,
                    resolved: true,
                    resolvedUrl: nextUrl,
                    loadFailed: false,
                    triedDirectFallback: false,
                }
                rememberAttachmentResolution(cacheKey, nextResolution)
                setResolution(nextResolution)
            })
            .catch(() => {
                if (!cancelled) {
                    const nextResolution = {
                        cacheKey,
                        sourceUrl: attachment.url,
                        resolved: true,
                        resolvedUrl: attachment.url,
                        loadFailed: true,
                        triedDirectFallback: true,
                    }
                    rememberAttachmentResolution(cacheKey, nextResolution)
                    setResolution(nextResolution)
                }
            })

        return () => {
            cancelled = true
        }
    }, [attachment.id, attachment.type, attachment.url, cacheKey, token])

    useEffect(() => {
        fallbackInFlightRef.current = false
    }, [attachment.url])

    useEffect(() => {
        if (currentResolution.loadFailed || !currentResolution.resolved) {
            setImageDecoded(false)
            return
        }
        const imageUrl = currentResolution.resolvedUrl
        if (decodedAttachmentImageCache.has(imageUrl)) {
            setImageDecoded(true)
            return
        }
        let cancelled = false
        setImageDecoded(false)
        decodeAttachmentImage(imageUrl)
            .then((size) => {
                if (size) rememberAttachmentImageSize(imageSizeKey, size.width, size.height)
                if (!cancelled) setImageDecoded(true)
            })
            .catch(() => {
                if (!cancelled) setImageDecoded(true)
            })
        return () => {
            cancelled = true
        }
    }, [currentResolution.loadFailed, currentResolution.resolved, currentResolution.resolvedUrl, imageSizeKey])

    const handleImageLoadError = () => {
        const shouldTryAuthenticatedFallback =
            !currentResolution.triedDirectFallback &&
            !currentResolution.resolvedUrl.startsWith('blob:') &&
            !fallbackInFlightRef.current

        if (shouldTryAuthenticatedFallback) {
            fallbackInFlightRef.current = true
            setResolution((current) => {
                if (current.cacheKey !== cacheKey) return current
                return {
                    ...current,
                    triedDirectFallback: true,
                }
            })
            void resolveAttachmentUrl(attachment.url, token ?? null, {
                forceAuthenticatedFetch: true,
                fallbackMimeType: attachment.type,
                attachmentId: attachment.id,
            })
                .then((nextUrl) => {
                    setResolution((current) => {
                        if (current.cacheKey !== cacheKey) {
                            if (nextUrl.startsWith('blob:')) URL.revokeObjectURL(nextUrl)
                            return current
                        }
                        const nextResolution = {
                            cacheKey,
                            sourceUrl: attachment.url,
                            resolved: true,
                            resolvedUrl: nextUrl,
                            loadFailed: false,
                            triedDirectFallback: true,
                        }
                        rememberAttachmentResolution(cacheKey, nextResolution)
                        return nextResolution
                    })
                })
                .catch(() => {
                    setResolution((current) => {
                        if (current.cacheKey !== cacheKey) return current
                        const nextResolution = {
                            ...current,
                            loadFailed: true,
                            triedDirectFallback: true,
                        }
                        rememberAttachmentResolution(cacheKey, nextResolution)
                        return nextResolution
                    })
                })
                .finally(() => {
                    fallbackInFlightRef.current = false
                })
            return
        }

        setResolution((current) => {
            if (current.cacheKey !== cacheKey) return current
            const nextResolution = {
                ...current,
                loadFailed: true,
                triedDirectFallback: true,
            }
            rememberAttachmentResolution(cacheKey, nextResolution)
            return nextResolution
        })
    }

    const handleImageLoad = (image: HTMLImageElement) => {
        rememberDecodedAttachmentImage(currentResolution.resolvedUrl)
        rememberAttachmentImageSize(imageSizeKey, image.naturalWidth, image.naturalHeight)
    }

    return {
        /** Empty until the address is known: an unresolved signed address is never shown. */
        src: currentResolution.resolved ? currentResolution.resolvedUrl : null,
        decoded: imageDecoded,
        failed: currentResolution.loadFailed,
        size: imageSize,
        handleImageLoad,
        handleImageLoadError,
    }
}
