import type { ServerSettingsPlace } from '../components/settings/server/serverSections'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Server, Channel, MemberInfo, Friend, FriendRequestsResponse, DmChannel, OwnershipOffer } from '../api/contracts'
import type { ServerNotificationPreference } from '../notificationPreferences'
import type { VoiceJoinStage } from '../webrtc/voiceJoinTiming'


interface NotificationChoicesState {
    mutedServerIds: string[]
    mutedChannelIds: string[]
    mutedDmChannelIds: string[]
    muteEndsAt: Record<string, number>
    serverNotificationLevels: Record<string, ServerNotificationPreference>
    voiceJoinChannelIds: string[]
}

type WatchedMediaKind = 'screen' | 'camera'
type ViewerIdsByPublisherId = Record<string, string[]>

const VIEWER_IDS = { screen: 'screenShareViewerIdsByPublisherId', camera: 'cameraViewerIdsByPublisherId' } as const

function withViewers(state: AppState, kind: WatchedMediaKind, publisherId: string, viewerIds: string[]): Partial<AppState> {
    const next = { ...state[VIEWER_IDS[kind]] }
    if (viewerIds.length > 0) next[publisherId] = viewerIds
    else delete next[publisherId]
    return { [VIEWER_IDS[kind]]: next }
}

/** The same object when the person neither watched nor was watched. */
function withoutViewer(viewers: ViewerIdsByPublisherId, userId: string): ViewerIdsByPublisherId {
    if (!viewers[userId] && !Object.values(viewers).some((ids) => ids.includes(userId))) return viewers
    return Object.fromEntries(Object.entries(viewers)
        .filter(([publisherId]) => publisherId !== userId)
        .map(([publisherId, ids]) => [publisherId, ids.filter((id) => id !== userId)] as const)
        .filter(([, ids]) => ids.length > 0))
}

interface AppState {
    // Servers
    servers: Server[]
    activeServerId: string | null
    serversLoading: boolean
    setServers: (servers: Server[]) => void
    setServersLoading: (loading: boolean) => void
    setActiveServer: (id: string | null) => void
    addServer: (server: Server) => void
    removeServer: (id: string) => void
    mutedServerIds: string[]
    mutedChannelIds: string[]
    mutedDmChannelIds: string[]
    /** When a mute ends (this device's clock, ms) by server, channel or conversation id; the others last until turned back on. */
    muteEndsAt: Record<string, number>
    /** Servers with their own choice; the others follow the setting of the device. */
    serverNotificationLevels: Record<string, ServerNotificationPreference>
    /** Voice channels whose joins the user wants to hear of. */
    voiceJoinChannelIds: string[]
    /** Unread badges of what becomes muted go away with it. Use the actions in notificationChoices.ts. */
    setNotificationChoices: (choices: Partial<NotificationChoicesState>) => void

    // Channels (current + cache per server for instant switch-back)
    channels: Channel[]
    activeChannelId: string | null
    setChannels: (channels: Channel[]) => void
    setActiveChannel: (id: string | null) => void
    /** The voice channel whose chat is open. It shows while that channel is the active one. */
    openVoiceChatId: string | null
    setOpenVoiceChat: (channelId: string | null) => void
    channelsByServerId: Record<string, Channel[]>
    membersByServerId: Record<string, MemberInfo[]>
    setChannelsForServer: (serverId: string, channels: Channel[]) => void
    setMembersForServer: (serverId: string, members: MemberInfo[]) => void

    // Members
    members: MemberInfo[]
    setMembers: (members: MemberInfo[]) => void

    // DM state shared across routes
    dmChannelIds: string[]
    setDmChannelIds: (ids: string[]) => void
    activeDmChannelId: string | null
    setActiveDmChannelId: (id: string | null) => void
    // Prefetched for Social (friends + DM channel list) so Social loads instantly
    friends: Friend[]
    dmChannels: DmChannel[]
    socialDataReady: boolean
    setFriends: (friends: Friend[]) => void
    setDmChannels: (channels: DmChannel[]) => void
    setSocialDataReady: (ready: boolean) => void
    dmUnread: Record<string, number>
    setDmUnreadFromChannels: (channels: DmChannel[], preserveChannelIds?: ReadonlySet<string>) => void
    incrementDmUnread: (channelId: string) => void
    clearDmUnread: (channelId: string) => void
    serverUnreadByChannel: Record<string, number>
    serverMentionsByChannel: Record<string, number>
    incrementServerUnread: (channelId: string) => void
    incrementServerMention: (channelId: string) => void
    clearServerUnread: (channelId: string) => void
    clearServerMention: (channelId: string) => void
    /** Replaces unread counts, mention counts and mutes with what the server holds. */
    applyServerNotificationState: (state: {
        unread: Record<string, number>
        mentions: Record<string, number>
    } & NotificationChoicesState) => void
    /** Friend requests waiting for an answer, received and sent. */
    friendRequests: FriendRequestsResponse
    setFriendRequests: (requests: FriendRequestsResponse) => void
    /** Servers whose owner offers them to this person; counted with the friend requests. */
    ownershipOffers: OwnershipOffer[]
    setOwnershipOffers: (offers: OwnershipOffer[]) => void
    // Voice presence (user_id -> channel_id | null)
    voiceStates: Record<string, string | null>
    setVoiceState: (userId: string, channelId: string | null, channelActiveSinceMs?: number | null) => void
    // Voice channel activity start time (channel_id -> epoch milliseconds while at least one participant is connected)
    voiceChannelActiveSince: Record<string, number>
    // Voice presence: user_id -> server_id when in a voice channel (null when left)
    voiceStateServerIds: Record<string, string | null>
    // Activity must not advertise stale voice presence after a socket reconnect.
    voiceActivityConnectionIds: Record<string, number>
    setVoiceStateServerId: (userId: string, serverId: string | null) => void
    // Voice control state (user_id -> mute/deafen)
    voiceControls: Record<string, { muted: boolean; deafened: boolean; serverMuted: boolean; serverDeafened: boolean; screenSharing: boolean; cameraOn: boolean }>
    setVoiceControl: (userId: string, muted: boolean, deafened: boolean, screenSharing: boolean, serverMuted?: boolean, serverDeafened?: boolean) => void
    setVoiceCamera: (userId: string, cameraOn: boolean) => void
    // Who watches a screen share, and who enlarged a camera, keyed by publisher user id.
    screenShareViewerIdsByPublisherId: ViewerIdsByPublisherId
    cameraViewerIdsByPublisherId: ViewerIdsByPublisherId
    setMediaViewer: (kind: WatchedMediaKind, publisherId: string, viewerId: string, watching: boolean) => void
    clearMediaViewerMembership: (userId: string) => void
    clearMediaViewersForPublisher: (kind: WatchedMediaKind, publisherId: string) => void

    // Voice speaking (for is-speaking halo)
    voiceSpeakingUserIds: string[]
    voiceLocalSpeaking: boolean
    /** The call is reconnecting and carries no sound, so nobody is shown speaking. */
    voiceMediaLost: boolean
    setVoiceSpeaking: (userIds: string[], local: boolean) => void

    // Voice channel we are currently in (stays set when navigating to Social so call does not drop)
    joinedVoiceChannelId: string | null
    setJoinedVoiceChannelId: (id: string | null) => void
    // Voice channel a join started from the channel list or voice stage is connecting to
    joiningVoiceChannelId: string | null
    setJoiningVoiceChannelId: (id: string | null) => void
    // Stage the voice join in progress is waiting for, shown while it connects
    voiceJoinStage: VoiceJoinStage | null
    setVoiceJoinStage: (stage: VoiceJoinStage | null) => void
    // Voice channel whose last join failed, so its view offers to try again
    voiceJoinFailedChannelId: string | null
    setVoiceJoinFailedChannelId: (id: string | null) => void
    // Modals
    showCreateServer: boolean
    showJoinServer: boolean
    setShowCreateServer: (show: boolean) => void
    setShowJoinServer: (show: boolean) => void
    /** When set, AppLayout opens server settings for this server (then clears). Used from unified sidebar. */
    openServerSettingsForServerId: string | null
    setOpenServerSettingsForServerId: (id: string | null) => void
    /** Optional preferred initial tab for unified server settings open request. */
    openServerSettingsForServerTab: ServerSettingsPlace | null
    setOpenServerSettingsForServerTab: (tab: ServerSettingsPlace | null) => void
    mobileSidebarPanel: 'none' | 'social' | 'channels'
    setMobileSidebarPanel: (panel: 'none' | 'social' | 'channels') => void
    closeMobileSidebar: () => void
    resetSessionState: () => void
}

const NO_REQUESTS: FriendRequestsResponse = { incoming: [], outgoing: [] }

export const useAppStore = create<AppState>()(
    persist(
        (set) => ({
            // Servers
            servers: [],
            activeServerId: null,
            serversLoading: false,
            setServers: (servers) => set((s) => JSON.stringify(s.servers) === JSON.stringify(servers) ? s : { servers }),
            setServersLoading: (loading) => set({ serversLoading: loading }),
            setActiveServer: (id) =>
                set((s) => {
                    if (s.activeServerId === id) return s
                    if (!id) {
                        return { activeServerId: null, activeChannelId: null, channels: [], members: [] }
                    }
                    const cachedChannels = s.channelsByServerId[id] ?? []
                    const cachedMembers = s.membersByServerId[id] ?? []
                    const hasCache = cachedChannels.length > 0
                    
                    let defaultChannelId = null
                    if (hasCache) {
                        let stored = null
                        try {
                            const raw = sessionStorage.getItem('voxpery-last-channel-ids')
                            if (raw) stored = (JSON.parse(raw) as Record<string, string>)[id] || null
                        } catch {
                            stored = null
                        }
                        if (stored && cachedChannels.some(c => c.id === stored)) {
                            defaultChannelId = stored
                        } else {
                            defaultChannelId = cachedChannels.find((c) => c.channel_type === 'text')?.id ?? cachedChannels[0]?.id ?? null
                        }
                    }

                    return {
                        activeServerId: id,
                        channels: cachedChannels,
                        members: cachedMembers,
                        activeChannelId: defaultChannelId,
                    }
                }),
            addServer: (server) => set((s) => ({ servers: [...s.servers, server] })),
            removeServer: (id) => set((s) => ({ servers: s.servers.filter((srv) => srv.id !== id) })),
            mutedServerIds: [],
            mutedChannelIds: [],
            mutedDmChannelIds: [],
            muteEndsAt: {},
            serverNotificationLevels: {},
            voiceJoinChannelIds: [],
            setNotificationChoices: (choices) =>
                set((s) => {
                    const serverUnreadByChannel = { ...s.serverUnreadByChannel }
                    const serverMentionsByChannel = { ...s.serverMentionsByChannel }
                    const newlyMutedChannels = [
                        ...(choices.mutedChannelIds ?? []).filter((id) => !s.mutedChannelIds.includes(id)),
                        ...(choices.mutedServerIds ?? [])
                            .filter((id) => !s.mutedServerIds.includes(id))
                            .flatMap((id) => (s.channelsByServerId[id] ?? []).map((channel) => channel.id)),
                    ]
                    const cleared = newlyMutedChannels.filter((id) => id in serverUnreadByChannel || id in serverMentionsByChannel)
                    if (cleared.length === 0) return choices
                    for (const channelId of cleared) {
                        delete serverUnreadByChannel[channelId]
                        delete serverMentionsByChannel[channelId]
                    }
                    return { ...choices, serverUnreadByChannel, serverMentionsByChannel }
                }),

            // Channels
            channels: [],
            activeChannelId: null,
            setChannels: (channels) => set((s) => JSON.stringify(s.channels) === JSON.stringify(channels) ? s : { channels }),
            setActiveChannel: (id) => set({ activeChannelId: id }),
            openVoiceChatId: null,
            setOpenVoiceChat: (channelId) => set({ openVoiceChatId: channelId }),
            channelsByServerId: {},
            membersByServerId: {},
            setChannelsForServer: (serverId, channels) =>
                set((s) => JSON.stringify(s.channelsByServerId[serverId]) === JSON.stringify(channels) ? s : { channelsByServerId: { ...s.channelsByServerId, [serverId]: channels } }),
            setMembersForServer: (serverId, members) =>
                set((s) => JSON.stringify(s.membersByServerId[serverId]) === JSON.stringify(members) ? s : { membersByServerId: { ...s.membersByServerId, [serverId]: members } }),

            // Members
            members: [],
            setMembers: (members) => set((s) => JSON.stringify(s.members) === JSON.stringify(members) ? s : { members }),

            // DM
            dmChannelIds: [],
            setDmChannelIds: (ids) => set((s) => JSON.stringify(s.dmChannelIds) === JSON.stringify(ids) ? s : { dmChannelIds: ids }),
            activeDmChannelId: null,
            setActiveDmChannelId: (id) => set({ activeDmChannelId: id }),
            friends: [],
            dmChannels: [],
            socialDataReady: false,
            setFriends: (friends) => set((s) => JSON.stringify(s.friends) === JSON.stringify(friends) ? s : { friends }),
            setDmChannels: (channels) => set((s) => JSON.stringify(s.dmChannels) === JSON.stringify(channels) ? s : { dmChannels: channels }),
            setSocialDataReady: (ready) => set({ socialDataReady: ready }),
            dmUnread: {},
            setDmUnreadFromChannels: (channels, preserveChannelIds) =>
                set((s) => {
                    const next = { ...s.dmUnread }
                    let changed = false

                    channels.forEach((channel) => {
                        if (preserveChannelIds?.has(channel.id)) return
                        const unreadCount = Number.isFinite(channel.unread_count)
                            ? Math.max(0, Math.trunc(channel.unread_count))
                            : 0

                        if (unreadCount > 0) {
                            if (next[channel.id] !== unreadCount) {
                                next[channel.id] = unreadCount
                                changed = true
                            }
                            return
                        }

                        if (next[channel.id]) {
                            delete next[channel.id]
                            changed = true
                        }
                    })

                    return changed ? { dmUnread: next } : s
                }),
            incrementDmUnread: (channelId) =>
                set((s) => ({ dmUnread: { ...s.dmUnread, [channelId]: (s.dmUnread[channelId] ?? 0) + 1 } })),
            clearDmUnread: (channelId) =>
                set((s) => ({ dmUnread: { ...s.dmUnread, [channelId]: 0 } })),
            serverUnreadByChannel: {},
            serverMentionsByChannel: {},
            incrementServerUnread: (channelId) =>
                set((s) => ({
                    serverUnreadByChannel: {
                        ...s.serverUnreadByChannel,
                        [channelId]: (s.serverUnreadByChannel[channelId] ?? 0) + 1,
                    },
                })),
            incrementServerMention: (channelId) =>
                set((s) => ({
                    serverMentionsByChannel: {
                        ...s.serverMentionsByChannel,
                        [channelId]: (s.serverMentionsByChannel[channelId] ?? 0) + 1,
                    },
                })),
            clearServerUnread: (channelId) =>
                set((s) => {
                    if (!s.serverUnreadByChannel[channelId]) return s
                    const next = { ...s.serverUnreadByChannel }
                    delete next[channelId]
                    return { serverUnreadByChannel: next }
                }),
            clearServerMention: (channelId) =>
                set((s) => {
                    if (!s.serverMentionsByChannel[channelId]) return s
                    const next = { ...s.serverMentionsByChannel }
                    delete next[channelId]
                    return { serverMentionsByChannel: next }
                }),
            applyServerNotificationState: ({ unread, mentions, ...choices }) =>
                set({
                    serverUnreadByChannel: unread,
                    serverMentionsByChannel: mentions,
                    ...choices,
                }),
            friendRequests: NO_REQUESTS,
            setFriendRequests: (friendRequests) => set({ friendRequests }),
            ownershipOffers: [],
            setOwnershipOffers: (offers) => set({ ownershipOffers: offers }),
            // Voice presence
            voiceStates: {},
            voiceChannelActiveSince: {},
            setVoiceState: (userId, channelId, channelActiveSinceMs) =>
                set((s) => {
                    const previousChannelId = s.voiceStates[userId] ?? null
                    const voiceStates = { ...s.voiceStates, [userId]: channelId }
                    const voiceChannelActiveSince = { ...s.voiceChannelActiveSince }
                    const channelHasParticipants = (targetChannelId: string) =>
                        Object.values(voiceStates).some((id) => id === targetChannelId)

                    if (previousChannelId && !channelHasParticipants(previousChannelId)) {
                        delete voiceChannelActiveSince[previousChannelId]
                    }
                    if (channelId && channelHasParticipants(channelId)) {
                        if (typeof channelActiveSinceMs === 'number' && Number.isFinite(channelActiveSinceMs)) {
                            voiceChannelActiveSince[channelId] = channelActiveSinceMs
                        } else if (!voiceChannelActiveSince[channelId]) {
                            voiceChannelActiveSince[channelId] = Date.now()
                        }
                    }

                    return { voiceStates, voiceChannelActiveSince }
                }),
            voiceStateServerIds: {},
            voiceActivityConnectionIds: {},
            setVoiceStateServerId: (userId, serverId) =>
                set((s) => ({
                    voiceStateServerIds: { ...s.voiceStateServerIds, [userId]: serverId },
                })),
            voiceControls: {},
            setVoiceControl: (userId, muted, deafened, screenSharing, serverMuted, serverDeafened) =>
                set((s) => ({
                    voiceControls: {
                        ...s.voiceControls,
                        [userId]: {
                            muted,
                            deafened,
                            serverMuted: serverMuted ?? s.voiceControls[userId]?.serverMuted ?? false,
                            serverDeafened: serverDeafened ?? s.voiceControls[userId]?.serverDeafened ?? false,
                            screenSharing,
                            cameraOn: s.voiceControls[userId]?.cameraOn ?? false,
                        },
                    },
                })),
            setVoiceCamera: (userId, cameraOn) =>
                set((s) => ({
                    voiceControls: {
                        ...s.voiceControls,
                        [userId]: {
                            muted: s.voiceControls[userId]?.muted ?? false,
                            deafened: s.voiceControls[userId]?.deafened ?? false,
                            serverMuted: s.voiceControls[userId]?.serverMuted ?? false,
                            serverDeafened: s.voiceControls[userId]?.serverDeafened ?? false,
                            screenSharing: s.voiceControls[userId]?.screenSharing ?? false,
                            cameraOn,
                        },
                    },
                })),
            screenShareViewerIdsByPublisherId: {},
            cameraViewerIdsByPublisherId: {},
            setMediaViewer: (kind, publisherId, viewerId, watching) =>
                set((s) => {
                    if (!publisherId || !viewerId || publisherId === viewerId) return s
                    const current = s[VIEWER_IDS[kind]][publisherId] ?? []
                    if (current.includes(viewerId) === watching) return s
                    return withViewers(s, kind, publisherId, watching
                        ? [...current, viewerId]
                        : current.filter((id) => id !== viewerId))
                }),
            clearMediaViewerMembership: (userId) =>
                set((s) => {
                    const screen = withoutViewer(s.screenShareViewerIdsByPublisherId, userId)
                    const camera = withoutViewer(s.cameraViewerIdsByPublisherId, userId)
                    if (screen === s.screenShareViewerIdsByPublisherId && camera === s.cameraViewerIdsByPublisherId) return s
                    return { screenShareViewerIdsByPublisherId: screen, cameraViewerIdsByPublisherId: camera }
                }),
            clearMediaViewersForPublisher: (kind, publisherId) =>
                set((s) => s[VIEWER_IDS[kind]][publisherId] ? withViewers(s, kind, publisherId, []) : s),

            // Voice speaking
            voiceSpeakingUserIds: [],
            voiceLocalSpeaking: false,
            voiceMediaLost: false,
            setVoiceSpeaking: (userIds, local) =>
                set({ voiceSpeakingUserIds: userIds, voiceLocalSpeaking: local }),

            // Voice channel we are in (persists across route changes)
            joinedVoiceChannelId: null,
            setJoinedVoiceChannelId: (id) => set({ joinedVoiceChannelId: id }),
            joiningVoiceChannelId: null,
            setJoiningVoiceChannelId: (id) => set({ joiningVoiceChannelId: id }),
            voiceJoinStage: null,
            setVoiceJoinStage: (stage) => set({ voiceJoinStage: stage }),
            voiceJoinFailedChannelId: null,
            setVoiceJoinFailedChannelId: (id) => set({ voiceJoinFailedChannelId: id }),

            // Modals
            showCreateServer: false,
            showJoinServer: false,
            setShowCreateServer: (show) => set({ showCreateServer: show }),
            setShowJoinServer: (show) => set({ showJoinServer: show }),
            openServerSettingsForServerId: null,
            setOpenServerSettingsForServerId: (id) => set({ openServerSettingsForServerId: id }),
            openServerSettingsForServerTab: null,
            setOpenServerSettingsForServerTab: (tab) => set({ openServerSettingsForServerTab: tab }),
            mobileSidebarPanel: 'none',
            setMobileSidebarPanel: (panel) => set({ mobileSidebarPanel: panel }),
            closeMobileSidebar: () => set({ mobileSidebarPanel: 'none' }),
            resetSessionState: () =>
                set(() => ({
                    servers: [],
                    activeServerId: null,
                    serversLoading: false,
                    channels: [],
                    activeChannelId: null,
                    openVoiceChatId: null,
                    channelsByServerId: {},
                    membersByServerId: {},
                    members: [],
                    dmChannelIds: [],
                    activeDmChannelId: null,
                    friends: [],
                    dmChannels: [],
                    socialDataReady: false,
                    dmUnread: {},
                    serverUnreadByChannel: {},
                    serverMentionsByChannel: {},
                    friendRequests: NO_REQUESTS,
                    ownershipOffers: [],
                    mutedDmChannelIds: [],
                    muteEndsAt: {},
                    serverNotificationLevels: {},
            voiceJoinChannelIds: [],
                    voiceStates: {},
                    voiceChannelActiveSince: {},
                    voiceStateServerIds: {},
                    voiceActivityConnectionIds: {},
                    voiceControls: {},
                    screenShareViewerIdsByPublisherId: {},
                    cameraViewerIdsByPublisherId: {},
                    voiceSpeakingUserIds: [],
                    voiceLocalSpeaking: false,
                    joinedVoiceChannelId: null,
                    joiningVoiceChannelId: null,
                    voiceJoinStage: null,
                    voiceJoinFailedChannelId: null,
                    showCreateServer: false,
                    showJoinServer: false,
                    openServerSettingsForServerId: null,
                    openServerSettingsForServerTab: null,
                    mobileSidebarPanel: 'none',
                })),
        }),
        {
            name: 'voxpery-app-storage',
            // Persist lightweight navigation + unread state so refresh doesn't silently clear routing cues.
            partialize: (s) => ({
                activeDmChannelId: s.activeDmChannelId,
                dmUnread: s.dmUnread,
                serverUnreadByChannel: s.serverUnreadByChannel,
                serverMentionsByChannel: s.serverMentionsByChannel,
                mutedServerIds: s.mutedServerIds,
                mutedChannelIds: s.mutedChannelIds,
                mutedDmChannelIds: s.mutedDmChannelIds,
                muteEndsAt: s.muteEndsAt,
                serverNotificationLevels: s.serverNotificationLevels,
                voiceJoinChannelIds: s.voiceJoinChannelIds,
            }),
        },
    ),
)
