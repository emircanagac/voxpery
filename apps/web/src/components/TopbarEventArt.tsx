import type { CSSProperties } from 'react'
import { useTopbarEvent, type TopbarPlace } from '../topbarEvents'

/** The drawing of the current event for one place of the top bar: a still picture that is only looked at. */
export default function TopbarEventArt({ place }: { place: TopbarPlace }) {
  const art = useTopbarEvent((s) => (s.shown ? s.event?.art[place] : undefined))
  if (!art) return null
  return (
    <span
      className={`topbar-event topbar-event--${place}`}
      style={{ '--topbar-event-art': `url("${art}")` } as CSSProperties}
      aria-hidden="true"
    />
  )
}
