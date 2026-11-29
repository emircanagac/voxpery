import { t } from '../i18n'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { dmApi, friendApi, serverApi, type MemberInfo } from '../api'
import { ROUTES } from '../routes'
import { setPersistedSocialView } from '../socialView'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useToastStore } from '../stores/toast'
import { messageAuthorProfile } from '../messageAuthorProfile'
import MemberProfileDialog, { type MemberProfileMember } from './MemberProfileDialog'

/** The profile card opened from a message's avatar or name; see {@link messageAuthorProfile}. */
export default function MessageAuthorProfileDialog({
    author,
    isDm,
    onClose,
}: {
    author: MemberProfileMember
    isDm: boolean
    onClose: () => void
}) {
    const navigate = useNavigate()
    const token = useAuthStore((state) => state.token)
    const currentUserId = useAuthStore((state) => state.user?.id)
    const pushToast = useToastStore((state) => state.pushToast)
    const { activeServerId, servers, members, friends, setFriends } = useAppStore(
        useShallow((state) => ({
            activeServerId: state.activeServerId,
            servers: state.servers,
            members: state.members,
            friends: state.friends,
            setFriends: state.setFriends,
        })),
    )
    const serverId = isDm ? null : activeServerId
    const [refreshed, setRefreshed] = useState<MemberInfo | undefined>(undefined)

    useEffect(() => {
        if (!serverId) return
        let cancelled = false
        void serverApi.get(serverId, token)
            .then((detail) => {
                if (!cancelled) setRefreshed(detail.members.find((entry) => entry.user_id === author.user_id))
            })
            .catch(() => {
                // Keep the cached member data when a background refresh is unavailable.
            })
        return () => {
            cancelled = true
        }
    }, [author.user_id, serverId, token])

    const liveMember = serverId ? members.find((entry) => entry.user_id === author.user_id) : undefined
    const member = useMemo(
        () => messageAuthorProfile(author, liveMember, refreshed),
        [author, liveMember, refreshed],
    )
    const ownerId = serverId ? servers.find((server) => server.id === serverId)?.owner_id : null
    const isSelf = author.user_id === currentUserId
    const isFriend = friends.some((friend) => friend.id === author.user_id)

    const sendDm = async () => {
        onClose()
        try {
            const channel = await dmApi.getOrCreateChannel(author.user_id, token)
            const store = useAppStore.getState()
            const nextChannels = [channel, ...store.dmChannels.filter((entry) => entry.id !== channel.id)]
            store.setDmChannels(nextChannels)
            store.setDmChannelIds(nextChannels.map((entry) => entry.id))
            store.setActiveDmChannelId(channel.id)
            store.clearDmUnread(channel.id)
            setPersistedSocialView('dm')
            navigate(ROUTES.dm)
        } catch (e) {
            pushToast({
                level: 'error',
                title: t('DM unavailable'),
                message: e instanceof Error ? e.message : t('Could not start a DM with {{username}}.', { username: member.username }),
            })
        }
    }

    const addFriend = async () => {
        onClose()
        try {
            await friendApi.sendRequest(member.username, token)
            setFriends(await friendApi.list(token))
        } catch (e) {
            pushToast({
                level: 'error',
                title: t('Add friend failed'),
                message: e instanceof Error ? e.message : t('Could not send friend request.'),
            })
        }
    }

    return (
        <MemberProfileDialog
            member={member}
            isServerOwner={!!ownerId && ownerId === author.user_id}
            onClose={onClose}
            actions={isSelf ? undefined : {
                canSendDm: !isDm,
                canAddFriend: !isFriend,
                onSendDm: isDm ? undefined : () => { void sendDm() },
                onAddFriend: () => { void addFriend() },
            }}
        />
    )
}
