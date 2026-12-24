import { resolveServerIconUrl } from '../api'
import type { Server } from '../types'
import ServerLetters from './ServerLetters'

/** A server's picture, or its letters; decorative, because the name stands beside it. */
export default function ServerPicture({ server, className }: { server: Pick<Server, 'id' | 'name' | 'icon_url'>; className: string }) {
  const url = resolveServerIconUrl(server.icon_url)
  return (
    <span className={className} aria-hidden="true">
      {url ? <img src={url} alt="" decoding="async" /> : <ServerLetters id={server.id} name={server.name} />}
    </span>
  )
}
