import { normalizePresence } from '../friendsList'
import AvatarImage from './AvatarImage'

/** A person's photo, or the first letter of their name, with a dot for `status` when it is given; decorative, because the name stands beside it. */
export default function PersonAvatar({ username, avatarUrl, status, playOnHoverOf }: {
  username: string
  avatarUrl?: string | null
  status?: string | null
  playOnHoverOf?: string
}) {
  return (
    <span className={status === undefined ? 'home-member-avatar' : `home-member-avatar avatar-status-${normalizePresence(status)}`} aria-hidden="true">
      {avatarUrl ? <AvatarImage url={avatarUrl} playOnHoverOf={playOnHoverOf} /> : username.charAt(0).toUpperCase()}
    </span>
  )
}
