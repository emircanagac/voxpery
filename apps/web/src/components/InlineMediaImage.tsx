import { t } from '../i18n'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { resolveInlineMediaUrl } from '../api'
import { trustedInlineMediaFallbackUrl } from '../inlineMediaSources'
import { getAttachmentImageSize, inlineMediaSizeKey, rememberAttachmentImageSize } from './chatAttachmentCache'

type InlineMediaImageProps = {
  src: string
  alt: string
  className?: string
  loading?: 'eager' | 'lazy'
}

type InlineMediaState = {
  useFallback: boolean
  loadFailed: boolean
}

const inlineMediaStateCache = new Map<string, InlineMediaState>()

export default function InlineMediaImage({ src, alt, className, loading = 'eager' }: InlineMediaImageProps) {
  const [state, setState] = useState<InlineMediaState>(() => (
    inlineMediaStateCache.get(src) ?? { useFallback: false, loadFailed: false }
  ))
  const trustedDirectUrl = useMemo(() => trustedInlineMediaFallbackUrl(src), [src])
  const proxiedUrl = resolveInlineMediaUrl(src) ?? src
  const primaryUrl = trustedDirectUrl ?? proxiedUrl
  const fallbackUrl = trustedDirectUrl && trustedDirectUrl !== primaryUrl ? trustedDirectUrl : null
  const activeUrl = state.useFallback && fallbackUrl ? fallbackUrl : primaryUrl
  const isSticker = className?.includes('sticker') ?? false
  // A GIF seen before is laid out at its own shape from the first frame, so a conversation that
  // ends with one does not move when it loads again (stickers always use a square box).
  const knownSize = isSticker ? null : getAttachmentImageSize(inlineMediaSizeKey(src))
  const sizeStyle = knownSize ? {
    '--inline-media-width': `${knownSize.width}px`,
    '--inline-media-ratio': `${knownSize.width} / ${knownSize.height}`,
    '--inline-media-ratio-value': `${knownSize.width / knownSize.height}`,
  } as CSSProperties : undefined

  useEffect(() => {
    setState(inlineMediaStateCache.get(src) ?? { useFallback: false, loadFailed: false })
  }, [src])

  if (state.loadFailed) {
    return (
      <span
        className={`${className ?? ''} inline-media-unavailable`.trim()}
        role="img"
        aria-label={t('{{alt}} unavailable', { alt })}
      />
    )
  }

  return (
    <img
      src={activeUrl}
      alt={alt}
      className={className}
      data-known-size={knownSize ? '' : undefined}
      style={sizeStyle}
      draggable={false}
      loading={loading}
      decoding="async"
      width={isSticker ? 120 : 320}
      height={isSticker ? 120 : 180}
      onLoad={(event) => {
        const image = event.currentTarget
        if (!isSticker) rememberAttachmentImageSize(inlineMediaSizeKey(src), image.naturalWidth, image.naturalHeight)
        const nextState = { useFallback: state.useFallback, loadFailed: false }
        inlineMediaStateCache.set(src, nextState)
        setState(nextState)
      }}
      onError={() => {
        if (!state.useFallback && fallbackUrl && activeUrl !== fallbackUrl) {
          const nextState = { useFallback: true, loadFailed: false }
          inlineMediaStateCache.set(src, nextState)
          setState(nextState)
          return
        }
        const nextState = { useFallback: state.useFallback, loadFailed: true }
        inlineMediaStateCache.set(src, nextState)
        setState(nextState)
      }}
    />
  )
}
