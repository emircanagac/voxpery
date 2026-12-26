import { Check } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { FriendRequest } from '../../api/contracts'
import { formatDay } from '../../dateFormat'
import { getLocaleTag, t } from '../../i18n'
import { pointerAnchor } from '../../menuAnchor'
import { FRIENDS_PLACE, openPersonMenu } from '../../stores/people'
import { useAppStore } from '../../stores/app'
import OwnershipOffers from '../OwnershipOffers'
import PersonAvatar from '../PersonAvatar'
import RequestGroup, { RequestRow } from './RequestGroup'

export interface FriendRequestsProps {
  incoming: FriendRequest[]
  outgoing: FriendRequest[]
  /** Whether a search narrows both lists. */
  searching: boolean
  pendingIds: ReadonlySet<string>
  onAccept: (requestId: string) => Promise<void>
  onDecline: (requestId: string) => Promise<void>
  onCancel: (requestId: string) => Promise<void>
}

/** "today" after other words on the line; a date keeps its capital. */
function sentOn(request: FriendRequest) {
  const day = formatDay(request.created_at)
  return /\d/.test(day) ? day : day.toLocaleLowerCase(getLocaleTag())
}

function openMenu(event: MouseEvent<HTMLElement>, userId: string, username: string, avatarUrl: string | null | undefined) {
  event.preventDefault()
  openPersonMenu({ user_id: userId, username, avatar_url: avatarUrl, role: '' }, { ...FRIENDS_PLACE, requestPending: true }, pointerAnchor(event))
}

export default function FriendRequests({ incoming, outgoing, searching, pendingIds, onAccept, onDecline, onCancel }: FriendRequestsProps) {
  const offers = useAppStore((state) => state.ownershipOffers.length)
  if (incoming.length + outgoing.length + offers === 0) {
    return (
      <p className="friends-none">
        {searching ? t('No matching requests.') : t('No requests are waiting. When someone adds you, it shows up here.')}
      </p>
    )
  }
  return (
    <>
      <OwnershipOffers />
      {incoming.length > 0 && (
        <RequestGroup title={t('Wants to be your friend')} count={incoming.length}>
          {incoming.map((request) => (
            <RequestRow
              key={request.id}
              picture={<PersonAvatar username={request.requester_username} avatarUrl={request.requester_avatar_url} />}
              name={request.requester_username}
              note={request.mutual_server_name
                ? `${t('Also in {{name}}', { name: request.mutual_server_name })} · ${sentOn(request)}`
                : formatDay(request.created_at)}
              onContextMenu={(event) => openMenu(event, request.requester_id, request.requester_username, request.requester_avatar_url)}
            >
              <button
                type="button"
                className="btn btn-secondary"
                aria-label={t('Decline friend request from {{username}}', { username: request.requester_username })}
                disabled={pendingIds.has(request.id)}
                onClick={() => void onDecline(request.id)}
              >
                {t('Decline')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                aria-label={t('Accept friend request from {{username}}', { username: request.requester_username })}
                disabled={pendingIds.has(request.id)}
                onClick={() => void onAccept(request.id)}
              >
                <Check size={15} aria-hidden="true" />
                {t('Accept')}
              </button>
            </RequestRow>
          ))}
        </RequestGroup>
      )}
      {outgoing.length > 0 && (
        <RequestGroup title={t('Sent by you')} count={outgoing.length}>
          {outgoing.map((request) => (
            <RequestRow
              key={request.id}
              picture={<PersonAvatar username={request.receiver_username} avatarUrl={request.receiver_avatar_url} />}
              name={request.receiver_username}
              note={`${t('Waiting for an answer')} · ${sentOn(request)}`}
              onContextMenu={(event) => openMenu(event, request.receiver_id, request.receiver_username, request.receiver_avatar_url)}
            >
              <button
                type="button"
                className="btn btn-secondary"
                aria-label={t('Cancel request to {{username}}', { username: request.receiver_username })}
                disabled={pendingIds.has(request.id)}
                onClick={() => void onCancel(request.id)}
              >
                {t('Cancel request')}
              </button>
            </RequestRow>
          ))}
        </RequestGroup>
      )}
    </>
  )
}
