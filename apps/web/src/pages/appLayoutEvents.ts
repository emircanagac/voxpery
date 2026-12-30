import { isBlocked } from '../stores/blocks'
import { t } from '../i18n'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useAuthStore } from '../stores/auth'
import { useAppStore } from '../stores/app'
import { serverApi, channelApi, messageApi, type Channel, type MessageWithAuthor, type WsEvent } from '../api'
import { useToastStore } from '../stores/toast'
import { scheduleChannelRead } from '../notificationSync'
import { rememberProfileUpdate, withRoleColors, withUpdatedAuthor } from '../messageAuthors'
import { withPinUpdate } from '../messagePins'
import { withoutMessage, withUpdatedMessage } from '../messageReplies'
import { applyIncomingMessage } from '../messageResilience'
import { playMessageNotificationSound, shouldPlayNotificationSound } from '../notificationSound'
import { applyNotificationChoices, notificationPreferenceForServer } from '../notificationChoices'
import { shouldNotifyForServerMessage, shouldTrackServerUnread } from '../notificationPreferences'
import { isAppBackgrounded, shouldShowPushNotification, showPushNotification } from '../pushNotifications'
import { applyProfileFields } from '../knownProfiles'
import { refreshOncePerBurst } from '../refreshBurst'
import { handleVoiceMemberMoveRequested } from '../webrtc/voiceMemberMove'
import { channelLabel } from '../voiceChat'
import { replyAfterChange, type ReplyTarget } from '../messageReplies'
import { messageMentionsUser, removalNoticeFor, type UiMessage } from './appLayoutModel'
import type { useSocketStore } from '../stores/socket'

type AppState = ReturnType<typeof useAppStore.getState>

export interface AppLayoutEventContext {
    isViewActive: boolean | undefined
    channels: Channel[]
    channelsByServerId: Record<string, Channel[]>
    mutedChannelIds: AppState['mutedChannelIds']
    mutedServerIds: AppState['mutedServerIds']
    incrementServerMention: AppState['incrementServerMention']
    incrementServerUnread: AppState['incrementServerUnread']
    setChannels: AppState['setChannels']
    setChannelCategoriesForServer: (serverId: string, categories: string[]) => void
    setChannelPins: Dispatch<SetStateAction<MessageWithAuthor[]>>
    setChannelServerMap: Dispatch<SetStateAction<Record<string, string>>>
    setMessages: Dispatch<SetStateAction<UiMessage[]>>
    setMyServerPermissions: Dispatch<SetStateAction<Record<string, number>>>
    activeChannelIdRef: RefObject<string | null>
    /** The channel whose messages are on screen; differs from the active one for a voice channel with its chat closed. */
    chatChannelIdRef: RefObject<string | null>
    activeServerIdRef: RefObject<string | null>
    channelServerMapRef: RefObject<Record<string, string>>
    messagesByChannelRef: RefObject<Record<string, UiMessage[]>>
    /** Whether an older part of the channel is loaded, not its latest messages. */
    isHistorical: (channelId: string) => boolean
    onMessageBelowHistory: (fromOther: boolean) => void
    onHistoryMessageDeleted: (channelId: string, messageId: string) => void
    setReplyingTo: Dispatch<SetStateAction<ReplyTarget | null>>
    tokenRef: RefObject<string | null>
    user: ReturnType<typeof useAuthStore.getState>['user']
    send: ReturnType<typeof useSocketStore.getState>['send']
    pushToast: ReturnType<typeof useToastStore.getState>['pushToast']
}

/** Applies a server event to the open server, channel and message list. */
export function handleAppLayoutEvent(event: WsEvent, {
    isViewActive,
    channels,
    channelsByServerId,
    mutedChannelIds,
    mutedServerIds,
    incrementServerMention,
    incrementServerUnread,
    setChannels,
    setChannelCategoriesForServer,
    setChannelPins,
    setChannelServerMap,
    setMessages,
    setMyServerPermissions,
    activeChannelIdRef,
    chatChannelIdRef,
    activeServerIdRef,
    channelServerMapRef,
    messagesByChannelRef,
    isHistorical,
    onMessageBelowHistory,
    onHistoryMessageDeleted,
    setReplyingTo,
    tokenRef,
    user,
    send,
    pushToast,
}: AppLayoutEventContext) {
    try {
        if (!event || typeof event.type !== 'string') return
        const refreshServerSnapshot = (sid: string, authToken: string | null, refreshChannels: boolean) => {
            refreshOncePerBurst(`server:${sid}:${refreshChannels ? 'all' : 'members'}`, () => loadServerSnapshot(sid, authToken, refreshChannels))
        }
        const loadServerSnapshot = (sid: string, authToken: string | null, refreshChannels: boolean) => {
            const detailPromise = serverApi.get(sid, authToken)
            const channelsPromise = refreshChannels
                ? serverApi.channels(sid, authToken).catch(() => [] as Channel[])
                : Promise.resolve([] as Channel[])
            const categoriesPromise = refreshChannels
                ? channelApi.listCategories(sid, authToken).catch(() => [])
                : Promise.resolve([] as Array<{ name: string }>)
            Promise.all([detailPromise, channelsPromise, categoriesPromise])
                .then(([detail, chs, categories]) => {
                    const store = useAppStore.getState()
                    const members = detail.members ?? []
                    store.setMembersForServer(sid, members)
                    if (detail.owner_id && store.servers.some((server) => server.id === sid && server.owner_id !== detail.owner_id)) {
                        store.setServers(store.servers.map((server) => server.id === sid ? { ...server, owner_id: detail.owner_id } : server))
                    }
                    if (activeServerIdRef.current === sid) {
                        store.setMembers(members)
                        // A role given to an author, or its new color, shows on their messages too.
                        setMessages((prev) => withRoleColors(prev, members))
                        setChannelPins((prev) => withRoleColors(prev, members))
                    }
                    Object.entries(messagesByChannelRef.current).forEach(([channelId, cached]) => {
                        if (channelServerMapRef.current[channelId] !== sid) return
                        messagesByChannelRef.current[channelId] = withRoleColors(cached, members)
                    })
                    setMyServerPermissions((prev) => ({ ...prev, [detail.id]: detail.my_permissions ?? 0 }))

                    if (!refreshChannels) return
                    store.setChannelsForServer(sid, chs)
                    setChannelServerMap((prev) => {
                        const next = { ...prev }
                        for (const ch of chs) next[ch.id] = ch.server_id
                        return next
                    })
                    if (activeServerIdRef.current !== sid) return
                    const currentActive = activeChannelIdRef.current
                    const lostChannel = currentActive
                        ? useAppStore.getState().channels.find((c) => c.id === currentActive && c.server_id === sid)
                        : undefined
                    setChannels(chs)
                    setChannelCategoriesForServer(sid, categories.map((c) => c.name))
                    const stillValid = !!currentActive && chs.some((c) => c.id === currentActive)
                    if (!stillValid && lostChannel) {
                        useToastStore.getState().pushToast({
                            level: 'info',
                            title: t('Channel unavailable'),
                            message: t('{{name}} is no longer available to you.', { name: channelLabel(lostChannel) }),
                        })
                    }
                    if (!stillValid) {
                        const target = chs.find((c) => c.channel_type === 'text')?.id ?? chs[0]?.id ?? null
                        store.setActiveChannel(target)
                    }
                })
                .catch(() => { })
        }
        switch (event.type) {
            case 'NewMessage': {
                const d = event.data
                const incomingChannelId = d.channel_id
                const incoming = d.message
                if (!incomingChannelId || !incoming) break
                const isCurrentVisibleChannel =
                    incomingChannelId === chatChannelIdRef.current
                    && isViewActive
                const callsForAttention = incoming.author?.user_id !== user?.id && !isBlocked(incoming.author?.user_id)
                if (isHistorical(incomingChannelId)) {
                    // An older page is loaded: the new message is not next to it, so it is only counted.
                    onMessageBelowHistory(callsForAttention)
                } else if (isCurrentVisibleChannel) {
                    setMessages((prev) => {
                        const next = applyIncomingMessage(prev, incoming, d.client_request_id, user?.id)
                        messagesByChannelRef.current[incomingChannelId] = next
                        return next
                    })
                } else {
                    const cached = messagesByChannelRef.current[incomingChannelId]
                    if (cached?.length) {
                        messagesByChannelRef.current[incomingChannelId] = applyIncomingMessage(cached, incoming, d.client_request_id, user?.id)
                    }
                }
                // Reading a message in the open channel moves the read mark on the server too.
                if (isCurrentVisibleChannel && !isAppBackgrounded() && incoming.author?.user_id !== user?.id) {
                    scheduleChannelRead(incomingChannelId, tokenRef.current ?? null, incoming.id)
                }
                // An open channel only reads its messages while the app is in the foreground.
                if (!isCurrentVisibleChannel || isAppBackgrounded()) {
                    if (callsForAttention) {
                        const incomingServerId = channelServerMapRef.current[incomingChannelId]
                        const isMention = messageMentionsUser(incoming.content, user?.username)
                        const isMutedServer = !!incomingServerId && mutedServerIds.includes(incomingServerId)
                        const isMutedChannel = mutedChannelIds.includes(incomingChannelId)
                        if (shouldTrackServerUnread({ isMention, isMutedServer, isMutedChannel })) {
                            incrementServerUnread(incomingChannelId)
                            if (isMention) {
                                incrementServerMention(incomingChannelId)
                            }
                        }

                        if (
                            incomingServerId
                            && shouldNotifyForServerMessage({
                                preference: notificationPreferenceForServer(incomingServerId),
                                isMention,
                                isMutedServer,
                                isMutedChannel,
                            })
                        ) {
                            if (shouldPlayNotificationSound(user?.status)) {
                                playMessageNotificationSound()
                            }
                            if (shouldShowPushNotification(user?.status)) {
                                const channel = channelsByServerId[incomingServerId]?.find((entry) => entry.id === incomingChannelId)
                                    ?? channels.find((entry) => entry.id === incomingChannelId)
                                const place = channel ? channelLabel(channel) : t('a channel')
                                showPushNotification({
                                    title: isMention ? t('Mention in {{place}}', { place }) : t('New message in {{place}}', { place }),
                                    body: `${incoming.author?.username ?? t('Someone')}: ${incoming.content.slice(0, 120)}`,
                                    tag: `server:${incomingServerId}:channel:${incomingChannelId}`,
                                    target: { kind: 'server_channel', serverId: incomingServerId, channelId: incomingChannelId },
                                })
                            }
                        }
                    }
                }
                break
            }
            case 'MessageDeleted': {
                const d = event.data
                const channelId = d.channel_id
                const messageId = d.message_id
                if (!channelId || !messageId) break
                onHistoryMessageDeleted(channelId, messageId)
                setReplyingTo((current) => replyAfterChange(current, messageId))
                if (channelId === chatChannelIdRef.current) {
                    setMessages((prev) => withoutMessage(prev, messageId))
                }
                const cached = messagesByChannelRef.current[channelId]
                if (cached) {
                    messagesByChannelRef.current[channelId] = withoutMessage(cached, messageId)
                }
                if (channelId === chatChannelIdRef.current) {
                    setChannelPins((prev) => withoutMessage(prev, messageId))
                }
                break
            }
            case 'MessagePinUpdated': {
                const d = event.data
                if (!d.channel_id || d.channel_id !== chatChannelIdRef.current) break
                const message = messagesByChannelRef.current[d.channel_id]?.find((m) => m.id === d.message_id)
                if (d.pinned && !message) {
                    messageApi.listPins(d.channel_id, tokenRef.current)
                        .then((pins) => {
                            if (chatChannelIdRef.current === d.channel_id) setChannelPins(pins)
                        })
                        .catch(() => {})
                    break
                }
                setChannelPins((prev) => withPinUpdate(prev, d, message))
                break
            }
            case 'MessageUpdated': {
                const d = event.data
                const channelId = d.channel_id
                const message = d.message
                if (!channelId || !message?.id) break
                setReplyingTo((current) => replyAfterChange(current, message.id, message))
                const update = (list: UiMessage[]) => withUpdatedMessage(list, message, d.viewer_id, user?.id)
                if (channelId === chatChannelIdRef.current) {
                    setMessages(update)
                }
                const cached = messagesByChannelRef.current[channelId]
                if (cached) {
                    messagesByChannelRef.current[channelId] = update(cached)
                }
                break
            }
            case 'PresenceUpdate': {
                const d = event.data
                const user_id = d.user_id
                const status = d.status
                if (!user_id || !status) break
                applyProfileFields(user_id, { status, status_message: d.status_message ?? null })
                break
            }
            case 'UserUpdated': {
                const d = event.data
                const updated = d.user
                const user_id = updated?.id
                if (!user_id) break

                // Messages carry a copy of their author; refresh it in the open channel,
                // every cached channel and the pinned list.
                const profile = { id: user_id, username: updated.username, avatar_url: updated.avatar_url ?? null }
                rememberProfileUpdate(profile)
                setMessages((prev) => withUpdatedAuthor(prev, profile))
                Object.entries(messagesByChannelRef.current).forEach(([cachedChannelId, cached]) => {
                    messagesByChannelRef.current[cachedChannelId] = withUpdatedAuthor(cached, profile)
                })
                setChannelPins((prev) => withUpdatedAuthor(prev, profile))

                applyProfileFields(user_id, {
                    username: updated.username,
                    avatar_url: updated.avatar_url ?? null,
                    banner_url: updated.banner_url ?? null,
                    about_me: updated.about_me,
                    status: updated.status,
                    status_message: updated.status_message ?? null,
                })
                break
            }
            case 'MemberJoined': {
                const d = event.data
                const eventSid = d.server_id
                if (!eventSid) break
                const t = tokenRef.current ?? null
                refreshServerSnapshot(eventSid, t, false)
                break
            }
            case 'MemberRoleUpdated': {
                const d = event.data
                const sid = d.server_id
                if (!sid) break
                const t = tokenRef.current ?? null
                refreshServerSnapshot(sid, t, true)
                break
            }
            case 'MemberTimeoutUpdated': {
                const d = event.data
                if (!d.server_id || !d.user_id) break
                const store = useAppStore.getState()
                const withTimeout = (list: typeof store.members) => list.map((member) => (
                    member.user_id === d.user_id ? { ...member, timed_out_until: d.timed_out_until } : member
                ))
                if (activeServerIdRef.current === d.server_id) store.setMembers(withTimeout(store.members ?? []))
                const cached = store.membersByServerId[d.server_id] ?? []
                if (cached.length > 0) store.setMembersForServer(d.server_id, withTimeout(cached))
                break
            }
            case 'ServerRolesUpdated': {
                const d = event.data
                const sid = d.server_id
                if (!sid) break
                const t = tokenRef.current ?? null
                refreshServerSnapshot(sid, t, true)
                break
            }
            case 'ChannelRead': {
                // Another window or device of this account read the channel.
                const d = event.data
                if (!d.channel_id || d.user_id !== user?.id) break
                const store = useAppStore.getState()
                store.clearServerUnread(d.channel_id)
                store.clearServerMention(d.channel_id)
                break
            }
            case 'NotificationChoicesUpdated': {
                if (event.data.choices) applyNotificationChoices(event.data.choices)
                break
            }
            case 'ServerUpdated': {
                const d = event.data
                if (!d.server_id) break
                const store = useAppStore.getState()
                if (!store.servers.some((server) => server.id === d.server_id)) break
                store.setServers(store.servers.map((server) => (server.id === d.server_id
                    ? {
                        ...server,
                        name: d.name,
                        icon_url: d.icon_url ?? undefined,
                        description: d.description ?? undefined,
                    }
                    : server)))
                // The event never carries the invite code; a reset link is read from the server list.
                refreshOncePerBurst('server-list', () => void serverApi.list(tokenRef.current ?? null).then((list) => {
                    const inviteCodes = new Map(list.map((server) => [server.id, server.invite_code]))
                    const current = useAppStore.getState()
                    current.setServers(current.servers.map((server) => (inviteCodes.has(server.id)
                        ? { ...server, invite_code: inviteCodes.get(server.id)! }
                        : server)))
                }).catch(() => {}))
                break
            }
            case 'ServerChannelsUpdated': {
                const d = event.data
                const sid = d.server_id
                if (!sid) break
                const t = tokenRef.current ?? null
                refreshServerSnapshot(sid, t, true)
                break
            }
            case 'MemberLeft': {
                const d = event.data
                const leftUserId = d.user_id
                const sid = d.server_id
                if (!leftUserId || !sid) break
                const store = useAppStore.getState()
                if (leftUserId === useAuthStore.getState().user?.id) {
                    // This account was kicked, banned or left elsewhere: drop the server
                    // instead of keeping its channels and composer on screen.
                    const serverName = store.servers.find((server) => server.id === sid)?.name
                    const removalNotice = serverName && removalNoticeFor(d.reason, serverName)
                    if (removalNotice) useToastStore.getState().pushToast({ level: 'info', ...removalNotice })
                    const remaining = store.servers.filter((server) => server.id !== sid)
                    store.setServers(remaining)
                    if (activeServerIdRef.current === sid) store.setActiveServer(remaining[0]?.id ?? null)
                    break
                }
                const filterList = (list: typeof store.members) => list.filter((m) => m.user_id !== leftUserId)

                if (activeServerIdRef.current === sid) {
                    store.setMembers(filterList(store.members ?? []))
                }
                const cached = store.membersByServerId[sid] ?? []
                if (cached.length > 0) {
                    store.setMembersForServer(sid, filterList(cached))
                }
                break
            }
            case 'VoiceStateUpdate': {
                const d = event.data
                const channel_id = d.channel_id
                const user_id = d.user_id
                const server_id = d.server_id
                const channel_active_since_ms = d.channel_active_since_ms
                if (!user_id) break
                const store = useAppStore.getState()
                store.setVoiceState(user_id, channel_id ?? null, channel_active_since_ms ?? null)
                store.setVoiceStateServerId(user_id, server_id ?? null)
                if (server_id && channel_id) {
                    const activeMembers = activeServerIdRef.current === server_id ? (store.members ?? []) : []
                    const cachedMembers = store.membersByServerId[server_id] ?? []
                    const knowsMember =
                        activeMembers.some((m) => m.user_id === user_id)
                        || cachedMembers.some((m) => m.user_id === user_id)
                    if (!knowsMember) {
                        const t = tokenRef.current ?? null
                        refreshServerSnapshot(server_id, t, false)
                    }
                }
                break
            }
            case 'VoiceControlUpdate': {
                const d = event.data
                const user_id = d.user_id
                const muted = d.muted
                const deafened = d.deafened
                const server_muted = d.server_muted
                const server_deafened = d.server_deafened
                const screen_sharing = d.screen_sharing
                const camera_on = d.camera_on
                if (!user_id) break
                const store = useAppStore.getState()
                store.setVoiceControl(
                    user_id,
                    !!muted,
                    !!deafened,
                    !!screen_sharing,
                    !!server_muted,
                    !!server_deafened,
                )
                store.setVoiceCamera(user_id, !!camera_on)
                // A server mute or deafen stays on the membership after the member leaves voice;
                // the member list keeps it, so its menu can lift it without a reload.
                if (d.server_id) {
                    const withRestriction = <T extends { user_id: string; voice_server_muted?: boolean; voice_server_deafened?: boolean }>(list: T[]) => (
                        list.some((member) => member.user_id === user_id
                            && (!!member.voice_server_muted !== !!server_muted || !!member.voice_server_deafened !== !!server_deafened))
                            ? list.map((member) => member.user_id === user_id
                                ? { ...member, voice_server_muted: !!server_muted, voice_server_deafened: !!server_deafened }
                                : member)
                            : null
                    )
                    if (activeServerIdRef.current === d.server_id) {
                        const next = withRestriction(store.members ?? [])
                        if (next) store.setMembers(next)
                    }
                    const cached = withRestriction(store.membersByServerId[d.server_id] ?? [])
                    if (cached) store.setMembersForServer(d.server_id, cached)
                }
                break
            }
            case 'VoiceMemberDisconnected': {
                // Every session of the account hears this; only the one in that call shows it.
                if (event.data.channel_id !== useAppStore.getState().joinedVoiceChannelId) break
                pushToast({
                    level: 'info',
                    title: t('Removed from voice'),
                    message: t('A moderator disconnected you from the voice channel.'),
                })
                break
            }
            case 'VoiceMemberMoveRequested': {
                const d = event.data
                const requestId = d.request_id
                const sourceChannelId = d.source_channel_id
                const channelId = d.channel_id
                if (!requestId || !sourceChannelId || !channelId) break
                const joinVoice = (window as Window & {
                    __voxperyJoinVoice?: (targetChannelId: string) => Promise<void>
                }).__voxperyJoinVoice
                void handleVoiceMemberMoveRequested(
                    {
                        requestId,
                        sourceChannelId,
                        destinationChannelId: channelId,
                    },
                    {
                        getJoinedVoiceChannelId: () => useAppStore.getState().joinedVoiceChannelId,
                        joinVoice,
                        send,
                        onError: (message) => pushToast({
                            level: 'error',
                            title: t('Voice move failed'),
                            message,
                        }),
                        // A member looking at the voice channel they were moved out of follows the
                        // move; one reading a text channel stays where they are.
                        onMoved: ({ sourceChannelId: from, destinationChannelId: to }) => {
                            const destination = useAppStore.getState().channels.find((channel) => channel.id === to)
                            if (activeChannelIdRef.current === from && destination) {
                                useAppStore.getState().setActiveChannel(to)
                            }
                            pushToast({
                                level: 'info',
                                title: t('Moved to another voice channel'),
                                message: destination
                                    ? t('A moderator moved you to {{name}}.', { name: destination.name })
                                    : t('A moderator moved you to another voice channel.'),
                            })
                        },
                    },
                )
                break
            }
            case 'VoiceMemberMoveResult': {
                const d = event.data
                const success = d.success === true
                if (!success) {
                    pushToast({
                        level: 'error',
                        title: t('Voice move failed'),
                        message: typeof d.message === 'string'
                            ? d.message
                            : t('The member could not be moved.'),
                    })
                }
                break
            }
        }
    } catch (err) {
        console.error('AppLayout WS handler error:', err)
    }
}
