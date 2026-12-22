import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react'
import { isAnimatedAvatarUrl, resolveAvatarUrl } from '../api/avatars'
import { useMotionAllowed } from '../hooks/useMotionAllowed'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  url: string | null | undefined
  /** Plays a moving photo (an open profile card, someone speaking). */
  playing?: boolean
  /** Plays a moving photo while the mouse is over the closest element matching this selector. */
  playOnHoverOf?: string
}

/**
 * A profile photo. A GIF shows its first frame until it should play, so lists neither download nor
 * draw animations; every other photo is a plain image.
 */
export default function AvatarImage({ url, playing = false, playOnHoverOf, alt = '', ...image }: Props) {
  if (isAnimatedAvatarUrl(url) && (playing || playOnHoverOf)) {
    return <PlayableAvatar url={url} playing={playing} playOnHoverOf={playOnHoverOf} alt={alt} {...image} />
  }
  return <img src={resolveAvatarUrl(url) ?? ''} alt={alt} {...image} />
}

function PlayableAvatar({ url, playing, playOnHoverOf, alt, ...image }: Props) {
  const ref = useRef<HTMLImageElement>(null)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    const area = playOnHoverOf ? ref.current?.closest(playOnHoverOf) : null
    if (!area) return
    // Touch has no hover: a tap would leave the photo playing.
    const enter = (event: Event) => { if ((event as PointerEvent).pointerType === 'mouse') setHovered(true) }
    const leave = () => setHovered(false)
    area.addEventListener('pointerenter', enter)
    area.addEventListener('pointerleave', leave)
    return () => {
      area.removeEventListener('pointerenter', enter)
      area.removeEventListener('pointerleave', leave)
    }
  }, [playOnHoverOf])

  const wanted = playing || hovered
  const animated = useMotionAllowed(wanted) && wanted
  return <img ref={ref} src={resolveAvatarUrl(url, { animated }) ?? ''} alt={alt} {...image} />
}
