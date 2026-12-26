import { useState } from 'react'
import { Check } from 'lucide-react'
import type { Friend } from '../api/contracts'
import { t } from '../i18n'
import { sendServerInvite } from '../serverInvites'
import { useAppStore } from '../stores/app'
import type { Server } from '../types'
import PersonAvatar from './PersonAvatar'

type Progress = { state: 'sending' | 'sent' } | { state: 'failed'; reason: string }

/** Friends who are not in the server yet, each with a button that sends them the invite. */
export default function InviteFriends({ server }: { server: Pick<Server, 'id' | 'invite_code'> }) {
  const friends = useAppStore((state) => state.friends)
  const members = useAppStore((state) => state.activeServerId === server.id ? state.members : state.membersByServerId[server.id])
  const [progress, setProgress] = useState<Record<string, Progress>>({})
  // Without the member list it is not known who is missing.
  if (!members?.length) return null
  const memberIds = new Set(members.map((member) => member.user_id))
  const missing = friends.filter((friend) => !memberIds.has(friend.id))
  if (missing.length === 0) return null

  const send = async (friend: Friend) => {
    const report = (next: Progress) => setProgress((current) => ({ ...current, [friend.id]: next }))
    report({ state: 'sending' })
    try {
      await sendServerInvite(server, friend.id)
      report({ state: 'sent' })
    } catch (error) {
      report({ state: 'failed', reason: error instanceof Error ? t(error.message) : t('Try again.') })
    }
  }

  return (
    <section className="invite-friends" aria-labelledby="invite-friends-title">
      <h3 id="invite-friends-title">{t('Your friends')}</h3>
      <ul>
        {missing.map((friend) => {
          const sent = progress[friend.id]
          return (
            <li key={friend.id}>
              <PersonAvatar username={friend.username} avatarUrl={friend.avatar_url} />
              <span className="invite-friends__copy">
                <span title={friend.username}>{friend.username}</span>
                {sent?.state === 'failed' && <small role="alert">{sent.reason}</small>}
              </span>
              {sent?.state === 'sent' ? (
                <span className="invite-friends__sent" role="status">{t('Sent')} <Check size={14} aria-hidden="true" /></span>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-label={t('Send invite to {{username}}', { username: friend.username })}
                  disabled={sent?.state === 'sending'}
                  onClick={() => void send(friend)}
                >
                  {t('Send')}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <p>{t('Friends already here are not listed.')}</p>
    </section>
  )
}
