import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { serverApi, type MemberInfo } from '../api'
import { acceptRequestWithNotice, addFriendWithNotice, useWaitingRequest } from '../friendRequests'
import { knownStatus } from '../knownProfiles'
import { messageAuthorProfile } from '../messageAuthorProfile'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useIsBlocked } from '../stores/blocks'
import { usePeopleStore, type PersonTarget } from '../stores/people'
import { unblockWithNotice } from '../unblock'
import MemberProfileDialog from './MemberProfileDialog'
import type { PersonDialog } from './PersonDialogs'

interface PersonProfileProps {
  target: PersonTarget & { focusNote?: boolean }
  onMessage: (userId: string) => void
  onDialog: (dialog: PersonDialog) => void
}

/** The profile card of anyone; a server member's card is filled and refreshed from the member list. */
export default function PersonProfile({ target, onMessage, onDialog }: PersonProfileProps) {
  const { member: known, serverId, inDm, focusNote } = target
  const userId = known.user_id
  const token = useAuthStore((state) => state.token)
  const me = useAuthStore((state) => state.user)
  const currentUserId = me?.id
  const close = usePeopleStore((state) => state.closeProfile)
  const isFriend = useAppStore((state) => state.friends.some((friend) => friend.id === userId))
  const blocked = useIsBlocked(userId)
  const waiting = useWaitingRequest(userId)
  const ownerId = useAppStore((state) => serverId ? state.servers.find((server) => server.id === serverId)?.owner_id : null)
  const liveMember = useAppStore((state) => serverId && serverId === state.activeServerId
    ? state.members.find((entry) => entry.user_id === userId)
    : undefined)
  const [refreshed, setRefreshed] = useState<MemberInfo | undefined>(undefined)

  useEffect(() => {
    if (!serverId) return
    let cancelled = false
    void serverApi.get(serverId, token)
      .then((detail) => {
        if (!cancelled) setRefreshed(detail.members.find((entry) => entry.user_id === userId))
      })
      .catch(() => {
        // Keep the cached member data when a background refresh is unavailable.
      })
    return () => { cancelled = true }
  }, [userId, serverId, token])

  // Outside a server the friend and conversation lists know the status; one's own account knows its own.
  const status = useAppStore((state) => serverId ? undefined : knownStatus(state, userId))
  const own = me && userId === me.id ? me : undefined
  const member = useMemo(() => {
    const filled = messageAuthorProfile(known, liveMember, refreshed)
    return serverId ? filled : {
      ...filled,
      status: own?.status ?? status ?? filled.status,
      account_created_at: filled.account_created_at ?? own?.created_at,
    }
  }, [known, liveMember, refreshed, serverId, own?.status, own?.created_at, status])
  const act = (action: () => void) => () => { close(); action() }

  return createPortal(
    <MemberProfileDialog
      member={member}
      isServerOwner={!!ownerId && ownerId === userId}
      focusNote={focusNote}
      onClose={close}
      actions={userId === currentUserId ? undefined : {
        canSendDm: !inDm && !blocked && !member.is_bot,
        canAddFriend: !isFriend && !blocked && !member.is_bot,
        blocked,
        onSendDm: act(() => onMessage(userId)),
        requestWaiting: waiting?.direction,
        onAddFriend: act(() => { void (waiting ? acceptRequestWithNotice(waiting.request) : addFriendWithNotice(member.username)) }),
        onBlock: blocked
          ? () => { void unblockWithNotice(member) }
          : act(() => onDialog({ kind: 'block', userId, username: member.username, avatarUrl: member.avatar_url ?? null })),
      }}
    />,
    document.body,
  )
}
