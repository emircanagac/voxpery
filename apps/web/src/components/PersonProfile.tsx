import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { serverApi, type MemberInfo } from '../api'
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
  onAddFriend: (username: string) => void
  onDialog: (dialog: PersonDialog) => void
}

/** The profile card of anyone; a server member's card is filled and refreshed from the member list. */
export default function PersonProfile({ target, onMessage, onAddFriend, onDialog }: PersonProfileProps) {
  const { member: known, serverId, inDm, focusNote } = target
  const userId = known.user_id
  const token = useAuthStore((state) => state.token)
  const currentUserId = useAuthStore((state) => state.user?.id)
  const close = usePeopleStore((state) => state.closeProfile)
  const isFriend = useAppStore((state) => state.friends.some((friend) => friend.id === userId))
  const blocked = useIsBlocked(userId)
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

  const member = useMemo(() => messageAuthorProfile(known, liveMember, refreshed), [known, liveMember, refreshed])
  const act = (action: () => void) => () => { close(); action() }

  return createPortal(
    <MemberProfileDialog
      member={member}
      isServerOwner={!!ownerId && ownerId === userId}
      focusNote={focusNote}
      onClose={close}
      actions={userId === currentUserId ? undefined : {
        canSendDm: !inDm && !blocked,
        canAddFriend: !isFriend && !blocked,
        blocked,
        onSendDm: act(() => onMessage(userId)),
        onAddFriend: act(() => onAddFriend(member.username)),
        onBlock: blocked
          ? () => { void unblockWithNotice(member) }
          : act(() => onDialog({ kind: 'block', userId, username: member.username, avatarUrl: member.avatar_url ?? null })),
      }}
    />,
    document.body,
  )
}
