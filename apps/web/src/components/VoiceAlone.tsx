import { useEffect, useState, type ReactNode } from 'react'
import { Check, Link2, SendHorizontal } from 'lucide-react'
import { channelApi } from '../api/channels'
import type { Friend } from '../api/contracts'
import { copyToClipboard } from '../channelActions'
import { compareFriendsForList, isActiveFriend, normalizePresence } from '../friendsList'
import { t } from '../i18n'
import { serverInviteLink } from '../serverInvites'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { sendVoiceInvite, wasInvitedLately } from '../voiceInvites'
import PersonAvatar from './PersonAvatar'

type Progress = { state: 'sending' | 'sent' } | { state: 'failed'; reason: string }

/** The voice stage while nobody else is there: who could be asked to come, and the server's link. */
export default function VoiceAlone({ channelId, children }: { channelId: string; children: ReactNode }) {
  const channel = useAppStore((state) => Object.values(state.channelsByServerId).flat().find((entry) => entry.id === channelId)
    ?? state.channels.find((entry) => entry.id === channelId))
  const server = useAppStore((state) => state.servers.find((entry) => entry.id === channel?.server_id))
  const friends = useAppStore((state) => state.friends)
  const [reachable, setReachable] = useState<{ channelId: string; ids: Set<string> } | null>(null)
  const [progress, setProgress] = useState<Record<string, Progress>>({})

  // Who may come is asked anew when a friend is added or removed; who is online is known here.
  const friendIds = friends.map((friend) => friend.id).sort().join()
  useEffect(() => {
    if (!friendIds) return
    let current = true
    // Without an answer the link row still helps.
    channelApi.friends(channelId, useAuthStore.getState().token)
      .then((ids) => { if (current) setReachable({ channelId, ids: new Set(ids) }) }, () => {})
    return () => { current = false }
  }, [channelId, friendIds])

  if (!channel || !server) return <div className="voice-alone">{children}</div>

  const online = friends
    .filter((friend) => isActiveFriend(friend) && reachable?.channelId === channelId && reachable.ids.has(friend.id))
    .sort(compareFriendsForList)

  const invite = async (friend: Friend) => {
    const report = (next: Progress) => setProgress((current) => ({ ...current, [friend.id]: next }))
    report({ state: 'sending' })
    try {
      await sendVoiceInvite(channel, friend.id)
      report({ state: 'sent' })
    } catch (error) {
      report({ state: 'failed', reason: error instanceof Error ? t(error.message) : t('Try again.') })
    }
  }

  return (
    <div className="voice-alone">
      {children}
      <h2>{t("You're the first one here")}</h2>
      {online.length > 0 && (
        <>
          <p id="voice-alone-friends">{t('Friends in {{server}} who are online now:', { server: server.name })}</p>
          <ul aria-labelledby="voice-alone-friends">
            {online.map((friend) => {
              const step = progress[friend.id]
              return (
                <li key={friend.id}>
                  <PersonAvatar username={friend.username} avatarUrl={friend.avatar_url} status={friend.status} />
                  <span className="voice-alone__copy">
                    <span title={friend.username}>{friend.username}</span>
                    {step?.state === 'failed'
                      ? <small className="is-error" role="alert">{step.reason}</small>
                      : <small>{normalizePresence(friend.status) === 'dnd' ? t('Do Not Disturb') : t('Online')}</small>}
                  </span>
                  {wasInvitedLately(channelId, friend.id) ? (
                    <span className="voice-alone__sent" role="status"><Check size={15} aria-hidden="true" /> {t('Sent')}</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      aria-label={t('Invite {{username}} to {{channel}}', { username: friend.username, channel: channel.name })}
                      disabled={step?.state === 'sending'}
                      onClick={() => void invite(friend)}
                    >
                      <SendHorizontal size={14} aria-hidden="true" /> {t('Invite')}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
      {server.invite_code && (
        <div className="voice-alone__link">
          <span>{online.length > 0 ? t('Or share the server link') : t('Share the server link')}</span>
          <button type="button" className="btn btn-secondary" onClick={() => copyToClipboard(serverInviteLink(server), t('Invite link copied'))}>
            <Link2 size={14} aria-hidden="true" /> {t('Copy invite link')}
          </button>
        </div>
      )}
    </div>
  )
}
