import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Server, Users } from 'lucide-react'
import { mutualsApi, type Mutuals } from '../api/userNotes'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'

/** Names that fit on two lines; the rest is counted. */
const SHOWN_NAMES = 3

function Names({ icon, label, names }: { icon: ReactNode; label: string; names: string[] }) {
  if (names.length === 0) return null
  const more = names.length - SHOWN_NAMES
  return (
    <div className="mutuals-row" title={names.join(', ')}>
      {icon}
      <p>
        <span>{label}</span>{' '}
        <strong>{names.slice(0, SHOWN_NAMES).join(', ')}</strong>
        {more > 0 && <span> {t('and {{count}} more', { count: more })}</span>}
      </p>
    </div>
  )
}

/** The servers and friends the viewer shares with someone; nothing when there are none. */
export default function MutualsList({ userId }: { userId: string }) {
  const token = useAuthStore((state) => state.token)
  const servers = useAppStore((state) => state.servers)
  const friends = useAppStore((state) => state.friends)
  const [loaded, setLoaded] = useState<{ userId: string; mutuals: Mutuals } | null>(null)

  useEffect(() => {
    let current = true
    mutualsApi.get(userId, token)
      .then((mutuals) => { if (current) setLoaded({ userId, mutuals }) })
      // An older server does not know them; the profile is complete without.
      .catch(() => {})
    return () => { current = false }
  }, [userId, token])

  const mutuals = loaded?.userId === userId ? loaded.mutuals : null
  const [serverNames, friendNames] = useMemo(() => {
    const named = (ids: string[] | undefined, names: Map<string, string>) => (ids ?? []).flatMap((id) => names.get(id) ?? [])
    return [
      named(mutuals?.server_ids, new Map(servers.map((server) => [server.id, server.name]))),
      named(mutuals?.friend_ids, new Map(friends.map((friend) => [friend.id, friend.username]))),
    ]
  }, [friends, mutuals, servers])
  if (serverNames.length + friendNames.length === 0) return null

  return (
    <section className="mutuals" aria-label={t('In common')}>
      <Names icon={<Server size={14} aria-hidden="true" />} label={t('Shared servers:')} names={serverNames} />
      <Names icon={<Users size={14} aria-hidden="true" />} label={t('Shared friends:')} names={friendNames} />
    </section>
  )
}
