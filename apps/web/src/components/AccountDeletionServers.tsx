import { useEffect, useState } from 'react'
import { authApi, type AccountDeletionPreview } from '../api'
import { useAuthStore } from '../stores/auth'

/** Lists the servers the account owns and who takes each one over when it is deleted. */
export default function AccountDeletionServers() {
  const token = useAuthStore((state) => state.token)
  const [preview, setPreview] = useState<AccountDeletionPreview | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void authApi.accountDeletionPreview(token)
      .then((result) => { if (!cancelled) setPreview(result) })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [token])

  if (failed) {
    return (
      <p className="delete-account-servers-note">
        Servers you own pass to their highest-ranked remaining member.
      </p>
    )
  }
  if (!preview || preview.owned_servers.length === 0) return null
  return (
    <section className="delete-account-servers" aria-label="Servers you own">
      <p className="delete-account-servers-note">Servers you own are handed on:</p>
      <ul>
        {preview.owned_servers.map((server) => (
          <li key={server.id}>
            <strong>{server.name}</strong>
            {server.successor
              ? <> passes to <strong>{server.successor.username}</strong>, its highest-ranked member.</>
              : ' has no other members and is left without an owner.'}
          </li>
        ))}
      </ul>
    </section>
  )
}
