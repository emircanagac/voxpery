import { friendApi } from './api'
import type { FriendRequest, FriendRequestAnswer } from './api/contracts'
import { t } from './i18n'
import { useAppStore } from './stores/app'
import { useAuthStore } from './stores/auth'
import { useToastStore } from './stores/toast'

/** What waits between this account and someone else: their request, or the one sent to them. */
export type WaitingRequest = { direction: 'incoming' | 'outgoing'; request: FriendRequest }

export function useWaitingRequest(userId: string): WaitingRequest | null {
  const { incoming, outgoing } = useAppStore((state) => state.friendRequests)
  const received = incoming.find((request) => request.requester_id === userId)
  if (received) return { direction: 'incoming', request: received }
  const sent = outgoing.find((request) => request.receiver_id === userId)
  return sent ? { direction: 'outgoing', request: sent } : null
}

export async function refreshFriendRequests() {
  useAppStore.getState().setFriendRequests(await friendApi.requests(useAuthStore.getState().token))
}

/** Sends a request; the answer says when one between the two already waits and nothing went out. */
export async function sendFriendRequest(username: string): Promise<FriendRequestAnswer> {
  const answer = await friendApi.sendRequest(username, useAuthStore.getState().token)
  // The request is out even when the lists cannot be read again right now.
  await refreshFriendRequests().catch(() => {})
  return answer?.status ?? 'sent'
}

export function friendRequestAnswerText(answer: FriendRequestAnswer, username: string): string {
  if (answer === 'already_received') return t('{{username}} already sent you a request. Accept it under Requests.', { username })
  if (answer === 'already_sent') return t('Your request to {{username}} is still waiting for an answer.', { username })
  return t('Friend request sent.')
}

const failure = (error: unknown) => error instanceof Error ? t(error.message) : t('Try again.')

/** Sends a request from a menu or profile card, where only a notice can show the result. */
export async function addFriendWithNotice(username: string) {
  const { pushToast } = useToastStore.getState()
  try {
    const answer = await sendFriendRequest(username)
    pushToast(answer === 'sent'
      ? { level: 'info', title: t('Friend request sent'), message: t('{{username}} becomes your friend once they accept it.', { username }) }
      : { level: 'info', title: t('A request already waits'), message: friendRequestAnswerText(answer, username) })
  } catch (error) {
    pushToast({ level: 'error', title: t('Add friend failed'), message: failure(error) })
  }
}

export async function acceptRequestWithNotice(request: FriendRequest) {
  const { pushToast } = useToastStore.getState()
  const { token } = useAuthStore.getState()
  try {
    await friendApi.acceptRequest(request.id, token)
    pushToast({ level: 'info', title: t('You are friends now'), message: t('{{username}} is in your friends list.', { username: request.requester_username }) })
    const [friends] = await Promise.all([friendApi.list(token), refreshFriendRequests()])
    useAppStore.getState().setFriends(friends)
  } catch (error) {
    pushToast({ level: 'error', title: t('Could not accept request'), message: failure(error) })
  }
}
