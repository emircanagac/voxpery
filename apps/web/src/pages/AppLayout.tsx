import { t } from '../i18n'
import { useEffect, useState, useRef, useCallback, useMemo, type FormEvent, type RefObject } from 'react'
import { markStartup } from '../startupTiming'
import { createPortal } from 'react-dom'
import { useCompactLayout, useNarrowLayout } from '../hooks/useCompactLayout'
import { useMemberDrawer } from '../hooks/useMemberDrawer'
import { useNavigate } from 'react-router'
import { useAuthStore } from '../stores/auth'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import { usePeopleStore } from '../stores/people'
import { useSocketStore } from '../stores/socket'
import { listInviteRules } from '../api/inviteRules'
import { serverApi, messageApi, channelApi, friendApi, type MessageWithAuthor, type Channel, type ServerRule, type ServerOnboardingGuide, type WsEvent } from '../api'
import ServerSidebar from '../components/ServerSidebar'
import ChannelSidebar from '../components/ChannelSidebar'
import { useDialogFocus } from '../hooks/useDialogFocus'
import { useChannelSubscriptions } from '../hooks/useChannelSubscriptions'
import { useMessageSearch } from '../hooks/useMessageSearch'
import { useHistoryWindow } from '../hooks/useHistoryWindow'
import ChatArea from '../components/ChatArea'
import MemberSidebar from '../components/MemberSidebar'
import VoiceChannelView from '../components/VoiceChannelView'
import { channelLabel, openChannelChat, shownChatChannelId } from '../voiceChat'
import ServerSettingsWindow from '../components/settings/server/ServerSettingsWindow'
import type { ServerSettingsPlace } from '../components/settings/server/serverSections'
import ServerWelcomeGuide from '../components/ServerWelcomeGuide'
import { joinVoiceChannelFromNavigation } from '../components/voiceChannelNavigation'
import { shouldShowServerWelcomeGuide } from '../serverWelcomeGuideVisibility'
import { useToastStore } from '../stores/toast'
import { activeTimeoutUntil, formatTimeoutUntil } from '../timeouts'
import { X } from 'lucide-react'
import { getUploadedDraftAttachments, hasPendingDraftAttachments } from '../draftAttachments'
import { useAttachmentDrafts } from '../hooks/useAttachmentDrafts'
import { enqueueMessageSend, isUnsentMessageId, mergeLatestPageWithHistory, reconcileConfirmedMessage, savedMessageOver, unsentMessageId, withoutFailedDuplicates } from '../messageResilience'
import { withAuthorsFrom } from '../messageAuthors'
import {
    clearMessageDraftIfUnchanged,
    readMessageDraft,
    saveMessageDraft,
} from '../messageDrafts'
import { isAppBackgrounded } from '../pushNotifications'
import { isChannelKeptUnread, keepChannelUnread, loadNotificationState, releaseChannelUnread, scheduleChannelRead } from '../notificationSync'
import { watchMutes } from '../notificationChoices'
import { adjacentId, sidebarChannelIds, sidebarTextChannelIds } from '../channelNavigation'
import { isEditableShortcutTarget } from '../voiceShortcuts'
import { getMemberPanelOpen, setMemberPanelOpen } from '../memberPanelPreference'
import { replyTo, withoutMessage, type ReplyTarget } from '../messageReplies'
import { countMessageCharacters, hasVisibleText, MESSAGE_MAX_CHARACTERS } from '../messageLength'
import { createSecureId } from '../secureId'
import { ROUTES } from '../routes'
import { serverInviteLink } from '../serverInvites'
import { handleAppLayoutEvent } from './appLayoutEvents'
import type { UiMessage } from './appLayoutModel'
import { MESSAGE_PAGE_SIZE, REPORT_REASONS, PERM_MANAGE_SERVER, PERM_MANAGE_CHANNELS, PERM_KICK_MEMBERS, PERM_BAN_MEMBERS, PERM_SEND_MESSAGES, PERM_MANAGE_MESSAGES, PERM_MANAGE_PINS, PERM_MUTE_MEMBERS, PERM_DEAFEN_MEMBERS, PERM_MOVE_MEMBERS, validateChannelNameInput, validateCategoryNameInput, validateChannelDescriptionInput, parseInviteInput, compareChannelsForSidebar, getStoredChannelId, setStoredChannelId, isWelcomeGuideDismissed, dismissWelcomeGuide } from './appLayoutModel'
import { notificationApi } from '../api/notifications'
import { useConversationUrl } from './useConversationUrl'
import ServerCreationDialogs from './ServerCreationDialogs'
import ServerConfirmDialogs from './ServerConfirmDialogs'

export interface AppLayoutProps {
    /** When true, do not render ServerSidebar (used inside UnifiedLayout which has its own sidebar). */
    skipServerSidebar?: boolean
    /** When true, the server chat view is visible (e.g. user switched from DM to Servers); used to scroll to bottom on re-enter. */
    isViewActive?: boolean
    serverDialogTriggerRef?: RefObject<HTMLElement | null>
}


/** A page hidden at least this long reloads the unread state when shown again. */
const UNREAD_RELOAD_AFTER_HIDDEN_MS = 15_000

export default function AppLayout({ skipServerSidebar = false, isViewActive, serverDialogTriggerRef: externalServerDialogTriggerRef }: AppLayoutProps) {

    const { token, user } = useAuthStore()
    const navigate = useNavigate()
    const {
        servers, serversLoading, activeServerId, activeChannelId, openVoiceChatId, setOpenVoiceChat, channels, members,
        setServers, setServersLoading, setActiveServer, setActiveChannel, setChannels, setMembers,
        setChannelsForServer, setMembersForServer,
        channelsByServerId,
        setFriends,
        voiceControls,
        serverUnreadByChannel,
        serverMentionsByChannel,
        incrementServerUnread,
        incrementServerMention,
        clearServerUnread,
        clearServerMention,
        mutedServerIds,
        mutedChannelIds,
        setShowCreateServer, setShowJoinServer,
        showCreateServer, showJoinServer,
        openServerSettingsForServerId,
        setOpenServerSettingsForServerId,
        openServerSettingsForServerTab,
        setOpenServerSettingsForServerTab,
        mobileSidebarPanel,
        setMobileSidebarPanel,
    } = useAppStore(
        useShallow((s) => ({
            servers: s.servers,
            serversLoading: s.serversLoading,
            activeServerId: s.activeServerId,
            activeChannelId: s.activeChannelId,
            openVoiceChatId: s.openVoiceChatId,
            setOpenVoiceChat: s.setOpenVoiceChat,
            channels: s.channels,
            members: s.members,
            setServers: s.setServers,
            setServersLoading: s.setServersLoading,
            setActiveServer: s.setActiveServer,
            setActiveChannel: s.setActiveChannel,
            setChannels: s.setChannels,
            setMembers: s.setMembers,
            setChannelsForServer: s.setChannelsForServer,
            setMembersForServer: s.setMembersForServer,
            channelsByServerId: s.channelsByServerId,
            friends: s.friends,
            setFriends: s.setFriends,
            dmChannels: s.dmChannels,
            setDmChannels: s.setDmChannels,
            setActiveDmChannelId: s.setActiveDmChannelId,
            setDmChannelIds: s.setDmChannelIds,
            voiceControls: s.voiceControls,
            serverUnreadByChannel: s.serverUnreadByChannel,
            serverMentionsByChannel: s.serverMentionsByChannel,
            incrementServerUnread: s.incrementServerUnread,
            incrementServerMention: s.incrementServerMention,
            clearServerUnread: s.clearServerUnread,
            clearServerMention: s.clearServerMention,
            mutedServerIds: s.mutedServerIds,
            mutedChannelIds: s.mutedChannelIds,
            setShowCreateServer: s.setShowCreateServer,
            setShowJoinServer: s.setShowJoinServer,
            showCreateServer: s.showCreateServer,
            showJoinServer: s.showJoinServer,
            openServerSettingsForServerId: s.openServerSettingsForServerId,
            setOpenServerSettingsForServerId: s.setOpenServerSettingsForServerId,
            openServerSettingsForServerTab: s.openServerSettingsForServerTab,
            setOpenServerSettingsForServerTab: s.setOpenServerSettingsForServerTab,
            mobileSidebarPanel: s.mobileSidebarPanel,
            setMobileSidebarPanel: s.setMobileSidebarPanel,
        }))
    )

    const [messages, setMessages] = useState<UiMessage[]>([])
    const [messageInput, setMessageInput] = useState('')
    const messageInputRef = useRef(messageInput)
    useEffect(() => { messageInputRef.current = messageInput }, [messageInput])
    const [replyingTo, setReplyingTo] = useState<ReplyTarget | null>(null)
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
    const [editingContent, setEditingContent] = useState('')
    const [editingReplyQuotePart, setEditingReplyQuotePart] = useState<string | null>(null)
    const [emptyInviteCopied, setEmptyInviteCopied] = useState(false)
    const [newServerName, setNewServerName] = useState('')
    const [newServerDescription, setNewServerDescription] = useState('')
    const [inviteCode, setInviteCode] = useState('')
    // The rules found for an invite pasted into the join dialog; they must be accepted before joining.
    const [joinRules, setJoinRules] = useState<{ code: string; rules: ServerRule[]; accepted: boolean } | null>(null)
    const [isJoiningServer, setIsJoiningServer] = useState(false)
    const [createServerError, setCreateServerError] = useState<string | null>(null)
    const [isCreatingServer, setIsCreatingServer] = useState(false)
    const [joinServerError, setJoinServerError] = useState<string | null>(null)
    const isMobileViewport = useCompactLayout()
    // Compact or not, there is no room for a right column.
    const isNarrowViewport = useNarrowLayout()
    // The channel whose messages are loaded, shown and marked read.
    const chatChannelId = shownChatChannelId({ activeChannelId, channelsByServerId, openVoiceChatId })
    const [memberPanelOpen, setMemberPanelOpenState] = useState(getMemberPanelOpen)
    // In a narrow window the list opens over the chat for the moment; the choice for wide windows stays.
    const memberDrawer = useMemberDrawer(isNarrowViewport && !isMobileViewport, activeChannelId)
    const isMemberListOpen = isNarrowViewport ? memberDrawer.isOpen : memberPanelOpen
    const toggleMemberPanel = useCallback(() => {
        if (isNarrowViewport) memberDrawer.toggle()
        else setMemberPanelOpenState((open) => !open)
    }, [isNarrowViewport, memberDrawer])

    useEffect(() => {
        setMemberPanelOpen(memberPanelOpen)
    }, [memberPanelOpen])

    useEffect(() => {
        setMessageInput(readMessageDraft(user?.id, 'channel', chatChannelId))
    }, [chatChannelId, user?.id])

    const handleMessageInputChange = useCallback((value: string) => {
        setMessageInput(value)
        saveMessageDraft(user?.id, 'channel', chatChannelId, value)
    }, [chatChannelId, user?.id])
    // Where the settings of the open server are; null when they are closed.
    const [serverSettings, setServerSettings] = useState<{ serverId: string; place: ServerSettingsPlace | null } | null>(null)
    const [showCreateChannel, setShowCreateChannel] = useState(false)
    const [showCreateCategory, setShowCreateCategory] = useState(false)
    const [createChannelName, setCreateChannelName] = useState('')
    const [createChannelType, setCreateChannelType] = useState<'text' | 'voice'>('text')
    const [createChannelCategory, setCreateChannelCategory] = useState('')
    const [createChannelDescription, setCreateChannelDescription] = useState('')
    const [createChannelError, setCreateChannelError] = useState<string | null>(null)
    const [createCategoryName, setCreateCategoryName] = useState('')
    const [createCategoryError, setCreateCategoryError] = useState<string | null>(null)
    const [channelCategoriesByServerId, setChannelCategoriesByServerId] = useState<Record<string, string[]>>({})
    const channelCategories = useMemo(
        () => activeServerId ? (channelCategoriesByServerId[activeServerId] ?? []) : [],
        [activeServerId, channelCategoriesByServerId],
    )
    const setChannelCategoriesForServer = useCallback((serverId: string, categories: string[]) => {
        setChannelCategoriesByServerId((current) => ({ ...current, [serverId]: categories }))
    }, [])
    const [categoryPermissionsTarget, setCategoryPermissionsTarget] = useState<string | null>(null)
    const [deleteCategoryConfirm, setDeleteCategoryConfirm] = useState<string | null>(null)
    const [deleteCategoryError, setDeleteCategoryError] = useState<string | null>(null)
    const [showRenameCategory, setShowRenameCategory] = useState(false)
    const [renameCategoryFrom, setRenameCategoryFrom] = useState<string | null>(null)
    const [renameCategoryName, setRenameCategoryName] = useState('')
    const [renameCategoryError, setRenameCategoryError] = useState<string | null>(null)
    const [showRenameChannel, setShowRenameChannel] = useState(false)
    const [renameChannelId, setRenameChannelId] = useState<string | null>(null)
    const [renameChannelName, setRenameChannelName] = useState('')
    const [renameChannelDescription, setRenameChannelDescription] = useState('')
    const [renameChannelError, setRenameChannelError] = useState<string | null>(null)
    const [channelServerMap, setChannelServerMap] = useState<Record<string, string>>({})
    const [deleteMessageConfirmId, setDeleteMessageConfirmId] = useState<string | null>(null)
    const [deleteChannelConfirm, setDeleteChannelConfirm] = useState<Channel | null>(null)
    const [channelSettingsTarget, setChannelSettingsTarget] = useState<Channel | null>(null)
    const [hasMoreOlder, setHasMoreOlder] = useState(true)
    const [loadingOlder, setLoadingOlder] = useState(false)
    const [olderMessagesReady, setOlderMessagesReady] = useState(false)
    const [channelUnreadDividerCount, setChannelUnreadDividerCount] = useState(0)
    const [channelSearch, setChannelSearch] = useState('')
    const [searchDays, setSearchDays] = useState<number | null>(null)
    const [searchWholeServer, setSearchWholeServer] = useState(false)
    // Set while a result opens another channel: its search stays open there.
    const keepSearchRef = useRef(false)
    const [channelPins, setChannelPins] = useState<MessageWithAuthor[]>([])
    const [pinnedJumpTargetId, setPinnedJumpTargetId] = useState<string | null>(null)
    const [pinnedJumpLoadingId, setPinnedJumpLoadingId] = useState<string | null>(null)
    const [showMobileMemberSheet, setShowMobileMemberSheet] = useState(false)
    const [serverBootstrapLoadingId, setServerBootstrapLoadingId] = useState<string | null>(null)
    const [serverListReady, setServerListReady] = useState(false)
    const currentServerMember = useMemo(
        () => (user?.id ? members.find((member) => member.user_id === user.id) ?? null : null),
        [members, user?.id],
    )
    const pushToast = useToastStore((s) => s.pushToast)
    const attachmentDrafts = useAttachmentDrafts(user?.id, chatChannelId, token)
    const { connect, send, subscribe, isConnected, onReconnect } = useSocketStore()
    const [activeOnboardingGuide, setActiveOnboardingGuide] = useState<ServerOnboardingGuide | null>(null)
    const onboardingGuideCacheRef = useRef<Record<string, ServerOnboardingGuide>>({})
    const [welcomeGuideDismissed, setWelcomeGuideDismissed] = useState(false)
    const [reportTarget, setReportTarget] = useState<{
        kind: 'user' | 'message'
        userId: string
        username: string
        messageId?: string
        messageContent?: string
    } | null>(null)
    const [reportReason, setReportReason] = useState<(typeof REPORT_REASONS)[number]['value']>('spam')
    const [reportDetails, setReportDetails] = useState('')
    const [reportSubmitting, setReportSubmitting] = useState(false)
    const allKnownChannelIds = useMemo(() => {
        const seen = new Set<string>()
        for (const channel of channels) seen.add(channel.id)
        Object.values(channelsByServerId).forEach((serverChannels) => {
            serverChannels.forEach((channel) => seen.add(channel.id))
        })
        return Array.from(seen)
    }, [channels, channelsByServerId])
    // Refs to avoid stale closures in WebSocket handlers
    const activeChannelIdRef = useRef(activeChannelId)
    const chatChannelIdRef = useRef(chatChannelId)
    const pendingMessageFingerprintsRef = useRef(new Set<string>())
    const activeServerIdRef = useRef(activeServerId)
    const channelServerMapRef = useRef<Record<string, string>>({})
    const tokenRef = useRef(token)
    const createServerInFlightRef = useRef(false)
    const createServerRequestIdRef = useRef<string | null>(null)
    const serverDialogRef = useRef<HTMLFormElement | null>(null)
    const serverDialogTriggerRef = useRef<HTMLElement | null>(null)
    const serverSettingsReturnFocusRef = useRef<HTMLElement | null>(null)
    const channelDialogReturnFocusRef = useRef<HTMLElement | null>(null)
    // The menu item that opens a channel or category dialog is gone when the dialog closes.
    const returnFocusToServerMenu = () => {
        channelDialogReturnFocusRef.current = document.querySelector<HTMLElement>('.channel-header-server')
    }
    const messagesByChannelRef = useRef<Record<string, UiMessage[]>>({})
    const serverBootstrapRequestRef = useRef(0)
    const channelMessagesRequestRef = useRef(0)
    const historyWindow = useHistoryWindow<UiMessage>({
        channelId: user ? chatChannelId : null,
        activeChannelIdRef: chatChannelIdRef,
        requestRef: channelMessagesRequestRef,
        pageSize: MESSAGE_PAGE_SIZE,
        read: (channelId) => messagesByChannelRef.current[channelId] ?? [],
        store: (channelId, next) => { messagesByChannelRef.current[channelId] = next },
        show: (_channelId, next, hasOlder) => {
            setMessages(next)
            setOlderMessagesReady(true)
            if (hasOlder !== undefined) setHasMoreOlder(hasOlder)
        },
        fetchAround: (channelId, messageId, limit) => messageApi.around(channelId, messageId, token, limit),
        fetchAfter: (channelId, messageId, limit) => messageApi.after(channelId, messageId, token, limit),
        fetchLatest: (channelId) => messageApi.list(channelId, token, undefined, MESSAGE_PAGE_SIZE),
        onLoadError: (which) => pushToast({
            level: 'error',
            title: which === 'latest' ? t('Could not load latest messages') : t('Could not load newer messages'),
            message: t('Try again.'),
        }),
    })
    const { close: closeHistoryWindow, isHistorical, jump: jumpInHistory, noteArrival, noteDeleted, returnToLatest, shown: shownMessages } = historyWindow

    useDialogFocus(serverDialogRef, showCreateServer || showJoinServer, serverDialogTriggerRef)

    useEffect(() => { activeChannelIdRef.current = activeChannelId }, [activeChannelId])
    useEffect(() => { chatChannelIdRef.current = chatChannelId }, [chatChannelId])
    const isViewActiveRef = useRef(isViewActive)
    useEffect(() => { isViewActiveRef.current = isViewActive }, [isViewActive])
    useEffect(() => { activeServerIdRef.current = activeServerId }, [activeServerId])
    useEffect(() => { channelServerMapRef.current = channelServerMap }, [channelServerMap])
    useEffect(() => { tokenRef.current = token }, [token])

    useEffect(() => {
        setEditingMessageId(null)
        setEditingContent('')
        setEditingReplyQuotePart(null)
        setReplyingTo(null)
    }, [chatChannelId])

    // ─── Data Fetching ─────────────────────────
    // Use user (not token) so web works: on web token is null and auth is via httpOnly cookie.
    const isLoggedIn = !!user

    useEffect(() => {
        if (!isLoggedIn) {
            setChannelCategoriesByServerId({})
            setServerBootstrapLoadingId(null)
        }
    }, [isLoggedIn])

    useEffect(() => {
        if (!isLoggedIn) {
            setServerListReady(false)
            return
        }
        setServerListReady(false)
        setServersLoading(true)
        serverApi.list(token)
            .then(setServers)
            .catch(console.error)
            .finally(() => {
                setServerListReady(true)
                setServersLoading(false)
            })
    }, [isLoggedIn, token, setServers, setServersLoading])

    // Unread counts, mention counts and mutes are kept by the server: load them at sign-in,
    // and again when something stops being muted.
    useEffect(() => {
        if (!isLoggedIn) return
        void loadNotificationState(token, () => (isViewActive ? chatChannelIdRef.current : null)).catch(() => {})
        return watchMutes(() => {
            void loadNotificationState(
                tokenRef.current ?? null,
                () => (isViewActiveRef.current ? chatChannelIdRef.current : null),
            ).catch(() => {})
        })
        // The view state is read when the response arrives; it must not restart the load.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isLoggedIn, token])

    // A page that was hidden for a while (a background tab, a phone app switched away) can miss
    // the `ChannelRead` of another device without its connection dropping, so it reloads the
    // unread state when it is shown again.
    useEffect(() => {
        if (!isLoggedIn) return
        let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null
        const onVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                hiddenAt ??= Date.now()
                return
            }
            const hiddenFor = hiddenAt === null ? 0 : Date.now() - hiddenAt
            hiddenAt = null
            if (hiddenFor < UNREAD_RELOAD_AFTER_HIDDEN_MS) return
            void loadNotificationState(
                tokenRef.current ?? null,
                () => (isViewActiveRef.current ? chatChannelIdRef.current : null),
            ).catch(() => {})
        }
        document.addEventListener('visibilitychange', onVisibilityChange)
        return () => document.removeEventListener('visibilitychange', onVisibilityChange)
    }, [isLoggedIn])

    useEffect(() => {
        if (!isLoggedIn || servers.length === 0) return
        const missingServerIds = servers
            .map((server) => server.id)
            .filter((serverId) => !(serverId in channelsByServerId))
        if (missingServerIds.length === 0) return
        let cancelled = false
        void Promise.all(
            missingServerIds.map(async (serverId) => {
                try {
                    const chs = await serverApi.channels(serverId, token)
                    if (!cancelled) {
                        setChannelsForServer(serverId, chs)
                        setChannelServerMap((prev) => {
                            const next = { ...prev }
                            for (const ch of chs) next[ch.id] = ch.server_id
                            return next
                        })
                    }
                } catch {
                    // ignore prefetch failures; active server fetch still handles visible route
                }
            }),
        )
        return () => {
            cancelled = true
        }
    }, [channelsByServerId, isLoggedIn, servers, setChannelsForServer, token])

    useEffect(() => {
        if (!isLoggedIn) return
        friendApi.list(token).then(setFriends).catch(() => { })
    }, [isLoggedIn, token, setFriends])

    useEffect(() => {
        if (!isMobileViewport) setShowMobileMemberSheet(false)
    }, [isMobileViewport])

    useEffect(() => {
        if (typeof document === 'undefined') return
        const root = document.documentElement
        if (isMobileViewport && showMobileMemberSheet) {
            root.classList.add('mobile-member-sheet-open')
            return () => {
                root.classList.remove('mobile-member-sheet-open')
            }
        }
        root.classList.remove('mobile-member-sheet-open')
        return () => {
            root.classList.remove('mobile-member-sheet-open')
        }
    }, [isMobileViewport, showMobileMemberSheet])

    useEffect(() => {
        if (!isMobileViewport || !showMobileMemberSheet) return
        const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
        const closeButton = document.querySelector<HTMLElement>('.mobile-member-sheet-close')
        closeButton?.focus()
        const onKeyDown = (event: KeyboardEvent) => {
            if (document.querySelector('.member-profile-dialog, [data-menu-layer]')) return
            if (event.key === 'Escape') {
                event.preventDefault()
                setShowMobileMemberSheet(false)
            } else if (event.key === 'Tab') {
                const controls = Array.from(document.querySelectorAll<HTMLElement>('.mobile-member-sheet :is(button:not(:disabled), [href], input, [tabindex="0"])'))
                    .filter((control) => control.getClientRects().length > 0)
                if (controls.length === 0) return
                const first = controls[0]
                const last = controls[controls.length - 1]
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault()
                    last.focus()
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault()
                    first.focus()
                }
            }
        }
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('keydown', onKeyDown)
            previousFocus?.focus()
        }
    }, [isMobileViewport, showMobileMemberSheet])

    useEffect(() => {
        setShowMobileMemberSheet(false)
    }, [activeServerId, activeChannelId])

    // Auto-select a default server (prefer the Voxpery default server) when logging in.
    useEffect(() => {
        if (!isLoggedIn) return
        if (activeServerId || servers.length === 0) return
        const preferred = servers.find((s) => s.invite_code === 'voxpery' || s.name === 'Voxpery') || servers[0]
        if (preferred) {
            setActiveServer(preferred.id)
        }
    }, [activeServerId, servers, setActiveServer, isLoggedIn])

    // When unified sidebar requested server settings for this server, open the modal.
    useEffect(() => {
        if (!openServerSettingsForServerId || openServerSettingsForServerId !== activeServerId) return
        setServerSettings({ serverId: activeServerId, place: openServerSettingsForServerTab })
        setOpenServerSettingsForServerId(null)
        setOpenServerSettingsForServerTab(null)
    }, [
        activeServerId,
        openServerSettingsForServerId,
        openServerSettingsForServerTab,
        setOpenServerSettingsForServerId,
        setOpenServerSettingsForServerTab,
    ])

    useEffect(() => {
        if (!activeServerId || !isLoggedIn) return
        const serverId = activeServerId
        const requestId = ++serverBootstrapRequestRef.current
        let cancelled = false
        const hasCachedChannels = (useAppStore.getState().channelsByServerId[serverId] ?? []).length > 0
        setServerBootstrapLoadingId(hasCachedChannels ? null : serverId)
        Promise.all([
            serverApi.channels(serverId, token),
            channelApi.listCategories(serverId, token).catch(() => []),
        ]).then(([chs, categories]) => {
            setChannelsForServer(serverId, chs)
            setChannelServerMap((prev) => {
                const next = { ...prev }
                for (const ch of chs) next[ch.id] = ch.server_id
                return next
            })
            if (cancelled || requestId !== serverBootstrapRequestRef.current || activeServerIdRef.current !== serverId) {
                return
            }
            setChannels(chs)
            setChannelCategoriesForServer(serverId, categories.map((c) => c.name))
            const currentActive = activeChannelIdRef.current
            const stillValid = !!currentActive && chs.some((c) => c.id === currentActive)
            if (!stillValid) {
                const stored = getStoredChannelId(serverId)
                const storedValid = !!stored && chs.some((c) => c.id === stored && c.channel_type === 'text')
                const target = storedValid ? stored : (chs.find((c) => c.channel_type === 'text')?.id ?? chs[0]?.id ?? null)
                setActiveChannel(target)
            }
        }).catch(console.error).finally(() => {
            if (!cancelled && requestId === serverBootstrapRequestRef.current && activeServerIdRef.current === serverId) {
                setServerBootstrapLoadingId(null)
            }
        })

        serverApi.get(serverId, token).then((detail) => {
            setMembersForServer(serverId, detail.members)
            setMyServerPermissions((prev) => ({ ...prev, [detail.id]: detail.my_permissions ?? 0 }))
            if (!cancelled && requestId === serverBootstrapRequestRef.current && activeServerIdRef.current === serverId) {
                setMembers(detail.members)
            }
        }).catch(console.error)
        return () => {
            cancelled = true
        }
    }, [activeServerId, isLoggedIn, token, setActiveChannel, setChannelCategoriesForServer, setChannels, setMembers, setChannelsForServer, setMembersForServer])

    useEffect(() => {
        if (!activeServerId || !isLoggedIn) {
            setActiveOnboardingGuide(null)
            setWelcomeGuideDismissed(false)
            return
        }

        const serverId = activeServerId
        let cancelled = false
        // A server seen before shows its guide from the first frame; the card appearing a moment
        // later would push the conversation down. The fresh copy replaces it when it arrives.
        setActiveOnboardingGuide(onboardingGuideCacheRef.current[serverId] ?? null)
        setWelcomeGuideDismissed(isWelcomeGuideDismissed(serverId))
        serverApi.getOnboardingGuide(serverId, token)
            .then((guide) => {
                onboardingGuideCacheRef.current[serverId] = guide
                if (!cancelled && activeServerIdRef.current === serverId) {
                    setActiveOnboardingGuide(guide)
                }
            })
            .catch(() => {
                if (!cancelled && activeServerIdRef.current === serverId) {
                    setActiveOnboardingGuide(null)
                }
            })

        return () => {
            cancelled = true
        }
    }, [activeServerId, isLoggedIn, token])

    const refreshActiveServerView = useCallback(async (serverId: string) => {
        if (!isLoggedIn) return
        try {
            const [chs, categories, detail] = await Promise.all([
                serverApi.channels(serverId, token),
                channelApi.listCategories(serverId, token).catch(() => []),
                serverApi.get(serverId, token),
            ])
            setChannelsForServer(serverId, chs)
            setChannelServerMap((prev) => {
                const next = { ...prev }
                for (const ch of chs) next[ch.id] = ch.server_id
                return next
            })
            setMembersForServer(serverId, detail.members)
            setMyServerPermissions((prev) => ({ ...prev, [detail.id]: detail.my_permissions ?? 0 }))
            if (activeServerIdRef.current === serverId) {
                setChannels(chs)
                setChannelCategoriesForServer(serverId, categories.map((c) => c.name))
                setMembers(detail.members)
            }
        } catch (err) {
            console.error(err)
        }
    }, [isLoggedIn, token, setChannelCategoriesForServer, setChannels, setChannelsForServer, setMembers, setMembersForServer])

    useEffect(() => {
        if (activeServerId && activeChannelId) {
            const currentChannel = channels.find((c) => c.id === activeChannelId)
            if (currentChannel && currentChannel.server_id === activeServerId && currentChannel.channel_type === 'text') {
                setStoredChannelId(activeServerId, activeChannelId)
            }
        }
    }, [activeServerId, activeChannelId, channels])

    useEffect(() => {
        if (!chatChannelId || !isLoggedIn) return
        const channelId = chatChannelId
        const requestId = ++channelMessagesRequestRef.current
        let cancelled = false
        if (!keepSearchRef.current) setChannelSearch('')
        keepSearchRef.current = false
        setPinnedJumpTargetId(null)
        setPinnedJumpLoadingId(null)
        closeHistoryWindow()
        setHasMoreOlder(true)
        setOlderMessagesReady(false)
        const cached = messagesByChannelRef.current[channelId]
        setMessages(cached ?? [])
        messageApi.list(channelId, token, undefined, MESSAGE_PAGE_SIZE).then((rows) => {
            const ui = rows.map((m) => ({ ...m, clientStatus: undefined, clientId: undefined, clientError: undefined, clientDraft: undefined }))
            if (cancelled || requestId !== channelMessagesRequestRef.current || chatChannelIdRef.current !== channelId) {
                return
            }
            // Read now, not before the request: a message sent meanwhile is in there.
            const merged = mergeLatestPageWithHistory(ui, withAuthorsFrom(messagesByChannelRef.current[channelId] ?? [], ui))
            messagesByChannelRef.current[channelId] = merged
            setMessages(merged)
            markStartup('firstMessages')
            setHasMoreOlder(rows.length >= MESSAGE_PAGE_SIZE)
            setOlderMessagesReady(true)
        }).catch((err) => {
            console.error(err)
            if (cancelled || requestId !== channelMessagesRequestRef.current || chatChannelIdRef.current !== channelId) {
                return
            }
            setHasMoreOlder(false)
            setOlderMessagesReady(true)
        })
        return () => {
            cancelled = true
        }
    }, [chatChannelId, closeHistoryWindow, isLoggedIn, token])

    const refreshActiveChannelMessages = useCallback(async (channelId: string) => {
        if (!isLoggedIn) return
        const requestId = ++channelMessagesRequestRef.current
        try {
            const rows = await messageApi.list(channelId, token, undefined, MESSAGE_PAGE_SIZE)
            if (requestId !== channelMessagesRequestRef.current) return
            if (isHistorical(channelId)) closeHistoryWindow()
            const cached = messagesByChannelRef.current[channelId] ?? []
            const ui = rows.map((m) => ({ ...m, clientStatus: undefined, clientId: undefined, clientError: undefined, clientDraft: undefined }))
            const merged = mergeLatestPageWithHistory(ui, withAuthorsFrom(cached, ui))
            messagesByChannelRef.current[channelId] = merged
            if (chatChannelIdRef.current === channelId) {
                setMessages(merged)
                setHasMoreOlder(rows.length >= MESSAGE_PAGE_SIZE)
                setOlderMessagesReady(true)
            }
        } catch (err) {
            console.error(err)
            if (chatChannelIdRef.current === channelId) {
                setHasMoreOlder(false)
                setOlderMessagesReady(true)
            }
        }
    }, [closeHistoryWindow, isHistorical, isLoggedIn, token])

    const channelSearchState = useMessageSearch(
        !isLoggedIn || !chatChannelId ? null : `${searchWholeServer ? activeServerId : chatChannelId}:${searchDays ?? ''}`,
        channelSearch,
        (_key, q) => searchWholeServer && activeServerId
            ? messageApi.searchServer(activeServerId, q, searchDays, token)
            : messageApi.search(chatChannelId ?? '', q, searchDays, token),
    )

    useEffect(() => {
        if (!chatChannelId || !isLoggedIn) return
        const channelId = chatChannelId
        let cancelled = false
        messageApi.listPins(channelId, token)
            .then((pins) => {
                if (!cancelled && chatChannelIdRef.current === channelId) setChannelPins(pins)
            })
            .catch(() => {
                if (!cancelled && chatChannelIdRef.current === channelId) setChannelPins([])
            })
        return () => {
            cancelled = true
        }
    }, [chatChannelId, token, isLoggedIn])

    const refreshChannelPins = useCallback(() => {
        if (!chatChannelId) return
        const channelId = chatChannelId
        messageApi.listPins(channelId, token)
            .then((pins) => {
                if (chatChannelIdRef.current === channelId) setChannelPins(pins)
            })
            .catch(() => {
                if (chatChannelIdRef.current === channelId) setChannelPins([])
            })
    }, [chatChannelId, token])

    useEffect(() => {
        if (!isLoggedIn) return
        const unsubscribe = onReconnect(() => {
            setServersLoading(true)
            serverApi.list(token)
                .then(setServers)
                .catch(() => {})
                .finally(() => setServersLoading(false))

            friendApi.list(token).then(setFriends).catch(() => {})
            // Messages missed while disconnected show up as badges again.
            void loadNotificationState(token, () => chatChannelIdRef.current).catch(() => {})

            const currentServerId = activeServerIdRef.current
            if (currentServerId) {
                void refreshActiveServerView(currentServerId)
            }

            const currentChannelId = chatChannelIdRef.current
            if (currentChannelId) {
                void refreshActiveChannelMessages(currentChannelId)
                messageApi.listPins(currentChannelId, token)
                    .then((pins) => {
                        if (chatChannelIdRef.current === currentChannelId) setChannelPins(pins)
                    })
                    .catch(() => {
                        if (chatChannelIdRef.current === currentChannelId) setChannelPins([])
                    })
            }
        })
        return () => unsubscribe()
    }, [isLoggedIn, onReconnect, refreshActiveChannelMessages, refreshActiveServerView, setFriends, setServers, setServersLoading, token])

    const handlePinChannelMessage = useCallback(async (messageId: string) => {
        if (!chatChannelId || !isLoggedIn) return
        try {
            await messageApi.pinMessage(chatChannelId, messageId, token)
            refreshChannelPins()
        } catch (e) {
            pushToast({ level: 'error', title: t('Pin failed'), message: e instanceof Error ? e.message : t('Failed to pin') })
        }
    }, [chatChannelId, token, isLoggedIn, refreshChannelPins, pushToast])

    const handleUnpinChannelMessage = useCallback(async (messageId: string) => {
        if (!chatChannelId || !isLoggedIn) return
        try {
            await messageApi.unpinMessage(chatChannelId, messageId, token)
            refreshChannelPins()
        } catch (e) {
            pushToast({ level: 'error', title: t('Unpin failed'), message: e instanceof Error ? e.message : t('Failed to unpin') })
        }
    }, [chatChannelId, token, isLoggedIn, refreshChannelPins, pushToast])

    const loadOlderMessages = useCallback(async () => {
        if (!chatChannelId || !isLoggedIn || loadingOlder || !hasMoreOlder) return
        const channelId = chatChannelId
        const requestId = channelMessagesRequestRef.current
        const current = messagesByChannelRef.current[channelId] ?? []
        const oldestId = current[0]?.id
        if (!oldestId) return
        setLoadingOlder(true)
        try {
            const rows = await messageApi.list(channelId, token, oldestId, MESSAGE_PAGE_SIZE)
            if (requestId !== channelMessagesRequestRef.current || chatChannelIdRef.current !== channelId) return
            const ui = rows.map((m) => ({ ...m, clientStatus: undefined, clientId: undefined, clientError: undefined, clientDraft: undefined }))
            const merged = [...ui, ...current]
            messagesByChannelRef.current[channelId] = merged
            if (chatChannelIdRef.current !== channelId) return
            setMessages(merged)
            if (rows.length < MESSAGE_PAGE_SIZE) setHasMoreOlder(false)
        } catch (e) {
            console.error('Load older messages failed', e)
        } finally {
            setLoadingOlder(false)
        }
    }, [chatChannelId, isLoggedIn, token, loadingOlder, hasMoreOlder])

    const handleJumpToPinnedMessage = useCallback(async (messageId: string, source: 'pin' | 'search' = 'pin') => {
        if (!chatChannelId || !isLoggedIn || pinnedJumpLoadingId) return
        const channelId = chatChannelId
        if (shownMessages(messages).some((message) => message.id === messageId)) {
            setPinnedJumpTargetId(messageId)
            return
        }
        setPinnedJumpLoadingId(messageId)
        try {
            if (!(await jumpInHistory(channelId, messageId))) return
            setPinnedJumpTargetId(messageId)
        } catch (error) {
            pushToast({
                level: 'error',
                title: t('Message unavailable'),
                message: error instanceof Error && error.message.includes(t('Message not found'))
                    ? source === 'pin' ? t('This pinned message is no longer available.') : t('This message is no longer available.')
                    : source === 'pin' ? t('Could not load this pinned message. Try again.') : t('Could not load this message. Try again.'),
            })
            if (source === 'pin') refreshChannelPins()
        } finally {
            if (chatChannelIdRef.current === channelId) setPinnedJumpLoadingId(null)
        }
    }, [chatChannelId, isLoggedIn, jumpInHistory, messages, pinnedJumpLoadingId, pushToast, refreshChannelPins, shownMessages])

    const showLatestMessages = async () => {
        if (await returnToLatest()) setPinnedJumpTargetId(messagesByChannelRef.current[chatChannelIdRef.current ?? '']?.at(-1)?.id ?? null)
    }

    const handlePinnedJumpVisible = useCallback(() => setPinnedJumpTargetId(null), [])

    // Keyboard: Alt+Up/Down for the previous/next text channel of the server (voice channels are
    // skipped, nothing is joined), Alt+Shift+Up/Down for the previous/next unread channel in any
    // server, Shift+Esc marks the open channel read. Nothing runs while a dialog is open, and on
    // macOS Option+arrows keep moving the caret in a text field.
    const [unreadDividerResetKey, setUnreadDividerResetKey] = useState(0)
    const channelCategoriesByServerIdRef = useRef(channelCategoriesByServerId)
    useEffect(() => { channelCategoriesByServerIdRef.current = channelCategoriesByServerId }, [channelCategoriesByServerId])
    useEffect(() => {
        if (!isViewActive) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey) return
            if (document.querySelector('[aria-modal="true"]')) return
            const store = useAppStore.getState()
            const serverId = store.activeServerId
            const channelId = store.activeChannelId
            if (!serverId) return
            if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                if (isEditableShortcutTarget(event.target) && /Mac|iPhone|iPad/.test(navigator.platform)) return
                const step = event.key === 'ArrowDown' ? 1 : -1
                event.preventDefault()
                if (!event.shiftKey) {
                    const ids = sidebarTextChannelIds(
                        store.channels.filter((channel) => channel.server_id === serverId),
                        channelCategoriesByServerIdRef.current[serverId] ?? [],
                    )
                    const next = adjacentId(ids, channelId, step)
                    if (next) setActiveChannel(next)
                    return
                }
                const serverOf = new Map<string, string>()
                const ids = store.servers.flatMap((server) => {
                    const channels = server.id === serverId
                        ? store.channels.filter((channel) => channel.server_id === serverId)
                        : store.channelsByServerId[server.id] ?? []
                    const ordered = sidebarChannelIds(channels, channelCategoriesByServerIdRef.current[server.id] ?? [])
                    for (const id of ordered) serverOf.set(id, server.id)
                    return ordered
                })
                const muted = new Set(store.mutedChannelIds)
                const mutedServers = new Set(store.mutedServerIds)
                const isUnread = (id: string) => {
                    const owner = serverOf.get(id)
                    if (!owner || muted.has(id) || mutedServers.has(owner)) return false
                    return (store.serverUnreadByChannel[id] ?? 0) > 0 || (store.serverMentionsByChannel[id] ?? 0) > 0
                }
                const next = adjacentId(ids, channelId, step, isUnread)
                const nextServer = next ? serverOf.get(next) : undefined
                if (!next || !nextServer) return
                if (nextServer !== serverId) {
                    setStoredChannelId(nextServer, next)
                    setActiveServer(nextServer)
                }
                openChannelChat(next)
                return
            }
            if (event.key === 'Escape' && event.shiftKey && !event.altKey && channelId) {
                event.preventDefault()
                clearServerUnread(channelId)
                clearServerMention(channelId)
                setChannelUnreadDividerCount(0)
                setUnreadDividerResetKey((key) => key + 1)
                releaseChannelUnread(channelId)
                scheduleChannelRead(channelId, tokenRef.current ?? null)
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [clearServerMention, clearServerUnread, isViewActive, setActiveChannel, setActiveServer])

    // "Mark unread": the server moves the read mark back; the badge shows what is unread again and
    // the conversation draws its divider at the chosen message (ChatArea) instead of the old one.
    const handleMarkUnread = useCallback(async (messageId: string) => {
        if (!chatChannelId) return
        const channelId = chatChannelId
        keepChannelUnread(channelId)
        let result: Awaited<ReturnType<typeof notificationApi.markChannelUnread>>
        try {
            result = await notificationApi.markChannelUnread(channelId, messageId, tokenRef.current ?? null)
        } catch (error) {
            releaseChannelUnread(channelId)
            throw error
        }
        useAppStore.setState((state) => ({
            serverUnreadByChannel: { ...state.serverUnreadByChannel, [channelId]: result.unread_count },
        }))
        setChannelUnreadDividerCount(0)
    }, [chatChannelId])

    // A message opened from elsewhere (a report card) once its channel is the open one.
    const [pendingMessageJump, setPendingMessageJump] = useState<{ channelId: string; messageId: string } | null>(null)
    useConversationUrl({
        active: !!isViewActive,
        activeServerId,
        activeChannelId,
        setActiveServer,
        setActiveChannel,
        openMessage: (target) => {
            openChannelChat(target.channelId)
            setPendingMessageJump(target)
        },
    })
    useEffect(() => {
        if (!pendingMessageJump || chatChannelId !== pendingMessageJump.channelId || !olderMessagesReady) return
        setPendingMessageJump(null)
        void handleJumpToPinnedMessage(pendingMessageJump.messageId, 'search')
    }, [chatChannelId, handleJumpToPinnedMessage, olderMessagesReady, pendingMessageJump])

    useEffect(() => {
        if (!chatChannelId || !isViewActive) {
            setChannelUnreadDividerCount(0)
            return
        }

        const unreadCount = useAppStore.getState().serverUnreadByChannel[chatChannelId] ?? 0
        setChannelUnreadDividerCount(unreadCount > 0 ? unreadCount : 0)
        clearServerUnread(chatChannelId)
        clearServerMention(chatChannelId)
        // A channel opened before the window has focus (a clicked system notification, a return
        // from the tray) still owes the server its read mark: the badge here is already cleared,
        // and without the mark the account's other devices keep showing it as unread.
        let readMarkOwed = isAppBackgrounded()
        if (!readMarkOwed) scheduleChannelRead(chatChannelId, tokenRef.current ?? null)

        // Messages that arrived while the app was in the background stay unread until the
        // user returns; then they get the divider and are marked read.
        // A channel the user marked unread stays unread until they leave it (or mark it read).
        const syncReadOnReturn = () => {
            if (isAppBackgrounded() || isChannelKeptUnread(chatChannelId)) return
            const pendingUnread = useAppStore.getState().serverUnreadByChannel[chatChannelId] ?? 0
            if (pendingUnread <= 0 && !readMarkOwed) return
            readMarkOwed = false
            if (pendingUnread > 0) setChannelUnreadDividerCount(pendingUnread)
            clearServerUnread(chatChannelId)
            clearServerMention(chatChannelId)
            scheduleChannelRead(chatChannelId, tokenRef.current ?? null)
        }
        window.addEventListener('focus', syncReadOnReturn)
        document.addEventListener('visibilitychange', syncReadOnReturn)
        return () => {
            window.removeEventListener('focus', syncReadOnReturn)
            document.removeEventListener('visibilitychange', syncReadOnReturn)
            releaseChannelUnread(chatChannelId)
        }
    }, [chatChannelId, clearServerMention, clearServerUnread, isViewActive])

    useEffect(() => {
        if (!chatChannelId) return
        const draft = sessionStorage.getItem('voxpery-draft-mention')
        if (!draft) return
        setMessageInput((prev) => {
            if (prev.trim()) return prev
            saveMessageDraft(user?.id, 'channel', chatChannelId, draft)
            return draft
        })
        sessionStorage.removeItem('voxpery-draft-mention')
    }, [chatChannelId, user?.id])

    // ─── WebSocket ─────────────────────────────

    // Handle incoming messages
    const [myServerPermissions, setMyServerPermissions] = useState<Record<string, number>>({})
    const handleWsEvent = useCallback((event: WsEvent) => {
        handleAppLayoutEvent(event, {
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
            onMessageBelowHistory: noteArrival,
            onHistoryMessageDeleted: noteDeleted,
            tokenRef,
            user,
            send,
            pushToast,
        })
    }, [channels, channelsByServerId, incrementServerMention, incrementServerUnread, isHistorical, isViewActive, mutedChannelIds, mutedServerIds, noteArrival, noteDeleted, pushToast, send, setChannelCategoriesForServer, setChannels, user])

    // Subscribe to WebSocket events (connection is managed globally by AppShell)
    useEffect(() => {
        if (!isLoggedIn) return

        const unsubscribe = subscribe(handleWsEvent)

        return () => {
            unsubscribe()
        }
    }, [isLoggedIn, token, connect, subscribe, handleWsEvent])

    // Subscribe to all known server channels so unread state works across servers.
    useChannelSubscriptions(allKnownChannelIds, isConnected, send)

    // ─── Handlers ──────────────────────────────

    const handleSendMessage = async (e?: FormEvent, forceContent?: string) => {
        e?.preventDefault()
        if (!canSendMessages) return
        if (!chatChannelId || !isLoggedIn) return
        const channelId = chatChannelId
        if (hasPendingDraftAttachments(attachmentDrafts.attachments)) {
            pushToast({
                level: 'error',
                title: t('Attachment still pending'),
                message: t('Finish uploading attachments or retry failed ones before sending.'),
            })
            return
        }
        const attachments = getUploadedDraftAttachments(attachmentDrafts.attachments)
        const isForcedContent = typeof forceContent === 'string'
        const inputValue = isForcedContent ? forceContent : messageInput
        if ((!hasVisibleText(inputValue) && attachments.length === 0)) return
        const bodyText = inputValue.trim()
        const answered = replyingTo
        if (countMessageCharacters(bodyText) > MESSAGE_MAX_CHARACTERS) {
            pushToast({ level: 'error', title: t('Message too long'), message: t('Messages can contain up to 4000 characters.') })
            return
        }
        const sendFingerprint = `${channelId}\n${answered?.id ?? ''}\n${bodyText}\n${JSON.stringify(attachments)}`
        if (pendingMessageFingerprintsRef.current.has(sendFingerprint)) return
        pendingMessageFingerprintsRef.current.add(sendFingerprint)
        // An older page is on screen: the message belongs below the latest ones, so load those first.
        if (isHistorical(channelId) && !(await returnToLatest())) {
            pendingMessageFingerprintsRef.current.delete(sendFingerprint)
            return
        }
        setReplyingTo(null)
        const clientId = createSecureId()
        const optimisticId = unsentMessageId(clientId)
        const optimistic: UiMessage = {
            id: optimisticId,
            channel_id: channelId,
            content: bodyText,
            attachments,
            reply_to: answered,
            created_at: new Date().toISOString(),
            edited_at: null,
            author: {
                user_id: user?.id ?? 'local',
                username: user?.username ?? t('You'),
                avatar_url: user?.avatar_url,
                role_color: currentServerMember?.role_color ?? null,
            },
            clientId,
            clientStatus: 'sending',
        }
        if (!isForcedContent) setMessageInput((current) => (current === inputValue ? '' : current))
        attachmentDrafts.clear(channelId)
        setMessages((prev) => {
            const next = [...withoutFailedDuplicates(prev, bodyText, attachments), optimistic]
            messagesByChannelRef.current[channelId] = next
            return next
        })
        try {
            // Sends of one channel go out in the order they were written; see createSendQueue.
            const msg = await enqueueMessageSend(`channel:${channelId}`, () => messageApi.send(channelId, bodyText, attachments, token, clientId, answered?.id))
            const applySentMessage = (current: UiMessage[]) => {
                return reconcileConfirmedMessage(current, clientId, msg)
            }
            if (chatChannelIdRef.current === channelId) {
                setMessages((prev) => {
                    const next = applySentMessage(prev)
                    messagesByChannelRef.current[channelId] = next
                    return next
                })
            } else {
                messagesByChannelRef.current[channelId] = applySentMessage(messagesByChannelRef.current[channelId] ?? [])
            }
            if (!isForcedContent) {
                clearMessageDraftIfUnchanged(user?.id, 'channel', channelId, inputValue)
            }
        } catch (err) {
            console.error('Failed to send:', err)
            const applyFailedMessage = (current: UiMessage[]) =>
                current.map((m) =>
                    m.clientId === clientId
                        ? { ...m, clientStatus: 'failed' as const, clientError: err instanceof Error ? err.message : t('Send failed'), clientDraft: isForcedContent ? undefined : inputValue }
                        : m
                ) as UiMessage[]
            if (chatChannelIdRef.current === channelId) {
                setMessages((prev) => {
                    const next = applyFailedMessage(prev)
                    messagesByChannelRef.current[channelId] = next
                    return next
                })
            } else {
                messagesByChannelRef.current[channelId] = applyFailedMessage(messagesByChannelRef.current[channelId] ?? [])
            }
            if (!isForcedContent && chatChannelIdRef.current === channelId && !messageInputRef.current) {
                setMessageInput(inputValue)
                if (answered) setReplyingTo((current) => current ?? { ...answered, restored: true })
            }
        } finally {
            pendingMessageFingerprintsRef.current.delete(sendFingerprint)
        }
    }

    const handleRetryMessage = async (clientId: string) => {
        if (!canSendMessages) return
        if (!chatChannelId || !isLoggedIn) return
        const channelId = chatChannelId
        const target = messages.find((m) => m.clientId === clientId)
        if (!target || target.clientStatus !== 'failed') return
        setMessages((prev) => {
            const next = prev.map((m) => (
                m.clientId === clientId ? { ...m, clientStatus: 'sending' as const, clientError: undefined } : m
            )) as UiMessage[]
            messagesByChannelRef.current[channelId] = next
            return next
        })
        try {
            const msg = await enqueueMessageSend(`channel:${channelId}`, () => messageApi.send(
                channelId,
                target.content,
                target.attachments ?? [],
                token,
                clientId,
                target.reply_to?.id,
            ))
            const applyRetriedMessage = (current: UiMessage[]) => reconcileConfirmedMessage(current, clientId, msg)
            if (chatChannelIdRef.current === channelId) {
                setMessages((prev) => {
                    const next = applyRetriedMessage(prev)
                    messagesByChannelRef.current[channelId] = next
                    return next
                })
            } else {
                messagesByChannelRef.current[channelId] = applyRetriedMessage(messagesByChannelRef.current[channelId] ?? [])
            }
            if (target.clientDraft && chatChannelIdRef.current === channelId) {
                setMessageInput((current) => (current === target.clientDraft ? '' : current))
                setReplyingTo((current) => (current?.restored ? null : current))
                clearMessageDraftIfUnchanged(user?.id, 'channel', channelId, target.clientDraft)
            }
        } catch (err) {
            const applyFailedRetry = (current: UiMessage[]) =>
                current.map((m) =>
                    m.clientId === clientId
                        ? { ...m, clientStatus: 'failed' as const, clientError: err instanceof Error ? err.message : t('Retry failed') }
                        : m
                ) as UiMessage[]
            if (chatChannelIdRef.current === channelId) {
                setMessages((prev) => {
                    const next = applyFailedRetry(prev)
                    messagesByChannelRef.current[channelId] = next
                    return next
                })
            } else {
                messagesByChannelRef.current[channelId] = applyFailedRetry(messagesByChannelRef.current[channelId] ?? [])
            }
        }
    }

    const handleRemoveLinkPreviews = async (messageId: string) => {
        if (!chatChannelId || !isLoggedIn) return
        try {
            const updated = await messageApi.removeLinkPreviews(messageId, token)
            setMessages((prev) => {
                const next = prev.map((m) => (m.id === updated.id ? updated : m))
                messagesByChannelRef.current[chatChannelId] = next
                return next
            })
        } catch (err) {
            pushToast({
                level: 'error',
                title: t('Could not remove link previews'),
                message: err instanceof Error ? err.message : t('Please try again.'),
            })
        }
    }

    const handleToggleChannelReaction = async (
        messageId: string,
        emoji: string,
        reacted: boolean,
    ) => {
        if (!chatChannelId || !isLoggedIn || !canSendMessages) return
        try {
            const updated = reacted
                ? await messageApi.removeReaction(messageId, emoji, token)
                : await messageApi.addReaction(messageId, emoji, token)
            setMessages((prev) => {
                const next = prev.map((m) => (m.id === updated.id ? { ...updated } : m))
                messagesByChannelRef.current[chatChannelId] = next
                return next
            })
        } catch (err) {
            pushToast({
                level: 'error',
                title: t('Reaction failed'),
                message: err instanceof Error ? err.message : t('Could not update reaction.'),
            })
        }
    }

    /** Drops a message that was never stored. Its text leaves the message box too, unless it was changed there. */
    const discardUnsentMessage = (messageId: string) => {
        if (!chatChannelId) return
        const channelId = chatChannelId
        const draft = messages.find((message) => message.id === messageId)?.clientDraft
        setMessages((prev) => {
            const next = prev.filter((message) => message.id !== messageId)
            messagesByChannelRef.current[channelId] = next
            return next
        })
        if (!draft) return
        setMessageInput((current) => (current === draft ? '' : current))
        setReplyingTo((current) => (current?.restored ? null : current))
        clearMessageDraftIfUnchanged(user?.id, 'channel', channelId, draft)
    }

    const handleDeleteMessage = async (messageId: string) => {
        if (!chatChannelId || !isLoggedIn) return
        try {
            await messageApi.delete(messageId, token)
            setMessages((prev) => {
                const next = withoutMessage(prev, messageId)
                messagesByChannelRef.current[chatChannelId] = next
                return next
            })
            setDeleteMessageConfirmId(null)
        } catch (err) {
            pushToast({
                level: 'error',
                title: t('Delete failed'),
                message: err instanceof Error ? err.message : t('Could not delete message'),
            })
            setDeleteMessageConfirmId(null)
        }
    }

    const handleReplyToMessage = useCallback((msg: UiMessage) => setReplyingTo(replyTo(msg)), [])

    const handleSaveEdit = useCallback(async () => {
        if (!editingMessageId || !isLoggedIn) return
        const body = editingContent.trim()
        if (!body && !editingReplyQuotePart) return
        const contentToSend = editingReplyQuotePart ? `${editingReplyQuotePart}\n\n${body}` : body
        if (countMessageCharacters(contentToSend) > MESSAGE_MAX_CHARACTERS) {
            pushToast({ level: 'error', title: t('Edit too long'), message: t('Messages can contain up to 4000 characters, including the reply quote.') })
            return
        }
        try {
            const updated = await messageApi.edit(editingMessageId, contentToSend, token)
            const withEdit = (list: UiMessage[]) => list.map((m) => (m.id === updated.id ? savedMessageOver<UiMessage>(m, updated) : m))
            setMessages(withEdit)
            if (chatChannelId) messagesByChannelRef.current[chatChannelId] = withEdit(messagesByChannelRef.current[chatChannelId] ?? [])
            setEditingMessageId(null)
            setEditingContent('')
            setEditingReplyQuotePart(null)
        } catch (err) {
            pushToast({
                level: 'error',
                title: t('Edit failed'),
                message: err instanceof Error ? err.message : t('Could not edit message'),
            })
        }
    }, [editingMessageId, editingContent, editingReplyQuotePart, token, chatChannelId, pushToast, isLoggedIn])

    const handleCancelEdit = useCallback(() => {
        setEditingMessageId(null)
        setEditingContent('')
        setEditingReplyQuotePart(null)
    }, [])

    const handleCreateServer = async (e: FormEvent) => {
        e.preventDefault()
        if (createServerInFlightRef.current) return
        setCreateServerError(null)
        if (!hasVisibleText(newServerName) || !isLoggedIn) return
        createServerInFlightRef.current = true
        setIsCreatingServer(true)
        const requestId = createServerRequestIdRef.current ?? createSecureId()
        createServerRequestIdRef.current = requestId
        try {
            const server = await serverApi.create(
                newServerName,
                newServerDescription.trim() || undefined,
                token,
                requestId,
            )
            const allServers = await serverApi.list(token)
            setServers(allServers)
            setActiveServer(server.id)
            if (!isViewActive) navigate(ROUTES.servers)
            setNewServerName('')
            setNewServerDescription('')
            createServerRequestIdRef.current = null
            setShowCreateServer(false)
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : t('Failed to create server.')
            setCreateServerError(message)
        } finally {
            createServerInFlightRef.current = false
            setIsCreatingServer(false)
        }
    }

    const handleJoinServer = async (e: FormEvent) => {
        e.preventDefault()
        setJoinServerError(null)
        const parsedInviteCode = parseInviteInput(inviteCode)
        if (!parsedInviteCode || !isLoggedIn || isJoiningServer) return
        setIsJoiningServer(true)
        try {
            if (joinRules?.code !== parsedInviteCode) {
                const rules = await listInviteRules(parsedInviteCode, token)
                if (rules.length > 0 && !servers.some((server) => server.id === rules[0].server_id)) {
                    setJoinRules({ code: parsedInviteCode, rules, accepted: false })
                    return
                }
            } else if (!joinRules.accepted) return
            const server = await serverApi.join(parsedInviteCode, token)
            const allServers = await serverApi.list(token)
            setServers(allServers)
            setActiveServer(server.id)
            if (!isViewActive) navigate(ROUTES.servers)
            setInviteCode('')
            setShowJoinServer(false)
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : t('Failed to join server.')
            setJoinServerError(message)
        } finally {
            setIsJoiningServer(false)
        }
    }

    const openCreateModal = (trigger?: HTMLElement) => {
        serverDialogTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
        createServerInFlightRef.current = false
        createServerRequestIdRef.current = null
        setIsCreatingServer(false)
        setCreateServerError(null)
        setShowCreateServer(true)
    }
    const openJoinModal = (trigger?: HTMLElement) => {
        serverDialogTriggerRef.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
        setJoinServerError(null)
        setShowJoinServer(true)
    }

    if (!showJoinServer && joinRules) setJoinRules(null)

    useEffect(() => {
        if (!showCreateServer && !showJoinServer) return
        const dialog = serverDialogRef.current
        const trigger = serverDialogTriggerRef.current
            ?? externalServerDialogTriggerRef?.current
        dialog?.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus()
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                if (showCreateServer && createServerInFlightRef.current) return
                if (showCreateServer) {
                    setShowCreateServer(false)
                    setCreateServerError(null)
                    createServerRequestIdRef.current = null
                } else {
                    setShowJoinServer(false)
                    setJoinServerError(null)
                }
                return
            }
            if (event.key !== 'Tab' || !dialog) return
            const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
                'input:not(:disabled), button:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
            )).filter((control) => control.getClientRects().length > 0)
            if (controls.length === 0) {
                event.preventDefault()
                dialog.focus()
                return
            }
            const first = controls[0]
            const last = controls[controls.length - 1]
            if (!dialog.contains(document.activeElement)) {
                event.preventDefault()
                ;(event.shiftKey ? last : first).focus()
            } else if (event.shiftKey && document.activeElement === first) {
                event.preventDefault()
                last.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault()
                first.focus()
            }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
            document.removeEventListener('keydown', onKeyDown, true)
            serverDialogTriggerRef.current = null
            if (externalServerDialogTriggerRef) externalServerDialogTriggerRef.current = null
            queueMicrotask(() => {
                if (trigger?.isConnected) trigger.focus()
            })
        }
    }, [externalServerDialogTriggerRef, setShowCreateServer, setShowJoinServer, showCreateServer, showJoinServer])
    const openServerSettings = (serverId: string, place: ServerSettingsPlace | null = null) => {
        serverSettingsReturnFocusRef.current = document.querySelector<HTMLElement>('.channel-header-server')
        if (activeServerId !== serverId) setActiveServer(serverId)
        setServerSettings({ serverId, place })
    }

    const activeServer = servers.find((s) => s.id === activeServerId)
    // Roles and permission overrides are managed by the server owner only.
    const isActiveServerOwner = !!(activeServer && user && activeServer.owner_id === user.id)
    const hasResolvedActiveChannel = !!activeChannelId && channels.some((c) => c.id === activeChannelId)
    const serverRouteLoading = isLoggedIn && (
        !serverListReady
        || (!!activeServerId && serverBootstrapLoadingId === activeServerId)
        || (servers.length > 0 && !activeServerId)
        || (!!activeServerId && channels.length > 0 && !hasResolvedActiveChannel)
    )
    const activeServerInviteLink = activeServer ? serverInviteLink(activeServer) : ''
    const isSoloServer = !!activeServer && members.length <= 1
    const activePerms = activeServerId ? myServerPermissions[activeServerId] ?? 0 : 0
    const activeChannelForPerms = activeChannelId ? channels.find((c) => c.id === activeChannelId) : null
    const activeChannelPerms =
        activeChannelForPerms != null
            ? (activeChannelForPerms.my_permissions ?? 0)
            : activePerms
    // Permissions-based gating (backend enforces same).
    const canManageChannels = (activePerms & PERM_MANAGE_CHANNELS) === PERM_MANAGE_CHANNELS
    // A timed-out member cannot send until the timeout ends; re-render when it does.
    const [timeoutClock, setTimeoutClock] = useState(() => Date.now())
    const ownTimeoutUntil = activeTimeoutUntil(members.find((member) => member.user_id === user?.id)?.timed_out_until, timeoutClock)
    const ownTimeoutEnd = ownTimeoutUntil?.getTime() ?? null
    useEffect(() => {
        if (ownTimeoutEnd == null) return
        const timer = window.setTimeout(() => setTimeoutClock(Date.now()), Math.min(Math.max(ownTimeoutEnd - Date.now(), 0) + 500, 2_147_000_000))
        return () => window.clearTimeout(timer)
    }, [ownTimeoutEnd])
    const composerBlockedMessage = ownTimeoutUntil ? t('You are timed out until {{time}}.', { time: formatTimeoutUntil(ownTimeoutUntil) }) : null
    const canSendMessages = (activeChannelPerms & PERM_SEND_MESSAGES) === PERM_SEND_MESSAGES && !ownTimeoutUntil
    const canManageMessages = (activeChannelPerms & PERM_MANAGE_MESSAGES) === PERM_MANAGE_MESSAGES
    const canManagePins = (activeChannelPerms & PERM_MANAGE_PINS) === PERM_MANAGE_PINS
    const hasManageServer = (activePerms & PERM_MANAGE_SERVER) === PERM_MANAGE_SERVER
    const canMuteMembers =
        hasManageServer || (activePerms & PERM_MUTE_MEMBERS) === PERM_MUTE_MEMBERS
    const canDeafenMembers =
        hasManageServer || (activePerms & PERM_DEAFEN_MEMBERS) === PERM_DEAFEN_MEMBERS
    const canMoveMembers =
        hasManageServer || (activePerms & PERM_MOVE_MEMBERS) === PERM_MOVE_MEMBERS
    const canDisconnectMembers = hasManageServer || canMuteMembers || canDeafenMembers
    const canBanMembers = (activePerms & PERM_BAN_MEMBERS) === PERM_BAN_MEMBERS
    useEffect(() => {
        setEmptyInviteCopied(false)
    }, [activeServerId, activeChannelId])

    const copyActiveServerInvite = useCallback(() => {
        if (!activeServerInviteLink || typeof navigator === 'undefined' || !navigator.clipboard) {
            pushToast({
                level: 'error',
                title: t('Copy failed'),
                message: t('Could not copy the invite link to your clipboard.'),
            })
            return
        }
        navigator.clipboard.writeText(activeServerInviteLink).then(() => {
            setEmptyInviteCopied(true)
            window.setTimeout(() => setEmptyInviteCopied(false), 1400)
        }).catch(() => {
            pushToast({
                level: 'error',
                title: t('Copy failed'),
                message: t('Could not copy the invite link to your clipboard.'),
            })
        })
    }, [activeServerInviteLink, pushToast])

    const openUserReport = useCallback((target: { user_id: string; username: string }) => {
        setReportTarget({
            kind: 'user',
            userId: target.user_id,
            username: target.username,
        })
        setReportReason('spam')
        setReportDetails('')
    }, [])

    // The person menu opens from many places; it asks here what the viewer may do in this server.
    const canKickMembers = (activePerms & PERM_KICK_MEMBERS) === PERM_KICK_MEMBERS
    const canTimeoutMembers = (activePerms & PERM_MANAGE_MESSAGES) === PERM_MANAGE_MESSAGES
    useEffect(() => {
        usePeopleStore.setState({
            server: activeServerId ? {
                serverId: activeServerId,
                kick: canKickMembers,
                ban: canBanMembers,
                timeout: canTimeoutMembers,
                mute: canMuteMembers,
                deafen: canDeafenMembers,
                move: canMoveMembers,
                disconnect: canDisconnectMembers,
                report: openUserReport,
            } : null,
        })
    }, [activeServerId, canBanMembers, canDeafenMembers, canDisconnectMembers, canKickMembers, canMoveMembers, canMuteMembers, canTimeoutMembers, openUserReport])

    const openMessageReport = useCallback((target: { id: string; author?: { user_id?: string; username?: string }; content: string }) => {
        if (!target.author?.user_id) return
        setReportTarget({
            kind: 'message',
            userId: target.author.user_id,
            username: target.author.username ?? t('Unknown user'),
            messageId: target.id,
            messageContent: target.content,
        })
        setReportReason('spam')
        setReportDetails('')
    }, [])

    const closeReportDialog = useCallback(() => {
        if (reportSubmitting) return
        setReportTarget(null)
        setReportReason('spam')
        setReportDetails('')
    }, [reportSubmitting])

    const handleSubmitReport = useCallback(async () => {
        if (!reportTarget || !activeServerId) return
        setReportSubmitting(true)
        try {
            if (reportTarget.kind === 'user') {
                await serverApi.reportUser(
                    activeServerId,
                    reportTarget.userId,
                    reportReason,
                    reportDetails.trim() || null,
                    token,
                )
            } else if (reportTarget.messageId) {
                await serverApi.reportMessage(
                    activeServerId,
                    reportTarget.messageId,
                    reportReason,
                    reportDetails.trim() || null,
                    token,
                )
            }
            pushToast({
                level: 'info',
                title: t('Report submitted'),
                message: reportTarget.kind === 'message'
                    ? t('The message was reported to the server moderators.')
                    : t('The user was reported to the server moderators.'),
            })
            setReportTarget(null)
            setReportReason('spam')
            setReportDetails('')
        } catch (err) {
            pushToast({
                level: 'error',
                title: t('Report failed'),
                message: err instanceof Error ? err.message : t('Could not submit report.'),
            })
        } finally {
            setReportSubmitting(false)
        }
    }, [activeServerId, pushToast, reportDetails, reportReason, reportTarget, token])

    useEffect(() => {
        if (
            !showCreateChannel
            && !showCreateCategory
            && !showCreateServer
            && !showJoinServer
            && !showRenameChannel
            && !showRenameCategory
            && !deleteMessageConfirmId
            && !deleteChannelConfirm
            && !deleteCategoryConfirm
        ) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            if (deleteCategoryConfirm) {
                setDeleteCategoryConfirm(null)
                setDeleteCategoryError(null)
                return
            }
            if (deleteChannelConfirm) {
                setDeleteChannelConfirm(null)
                return
            }
            if (deleteMessageConfirmId) {
                setDeleteMessageConfirmId(null)
                return
            }
            if (showRenameCategory) {
                setShowRenameCategory(false)
                setRenameCategoryError(null)
                setRenameCategoryFrom(null)
                return
            }
            if (showRenameChannel) {
                setShowRenameChannel(false)
                setRenameChannelError(null)
                setRenameChannelId(null)
                return
            }
            if (showCreateChannel) {
                setShowCreateChannel(false)
                setCreateChannelError(null)
                setCreateChannelCategory('')
                return
            }
            if (showCreateCategory) {
                setShowCreateCategory(false)
                setCreateCategoryError(null)
                return
            }
            if (showJoinServer) {
                setShowJoinServer(false)
                setJoinServerError(null)
                return
            }
            if (showCreateServer) {
                setShowCreateServer(false)
                setCreateServerError(null)
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
        }
    }, [
        showCreateChannel,
        showCreateCategory,
        showCreateServer,
        showJoinServer,
        showRenameChannel,
        showRenameCategory,
        deleteMessageConfirmId,
        deleteChannelConfirm,
        deleteCategoryConfirm,
        setShowCreateServer,
        setShowJoinServer,
    ])

    const activeChannel = channels.find((c) => c.id === activeChannelId)
    const voiceChatOpen = activeChannel?.channel_type === 'voice' && openVoiceChatId === activeChannel.id
    // Search results open in their own panel; the conversation stays visible.
    const displayedChannelMessages = useMemo(() => (
        shownMessages(messages.filter((message) => message.channel_id === chatChannelId))
    ), [chatChannelId, messages, shownMessages])
    const channelCategorySuggestions = useMemo(
        () =>
            Array.from(
                new Set(
                    [...channelCategories, ...channels.map((c) => c.category ?? '')]
                        .map((c) => c.trim())
                        .filter((c): c is string => !!c),
                ),
            ).sort((a, b) => a.localeCompare(b)),
        [channels, channelCategories],
    )
    const welcomeGuideNode = activeServer && activeOnboardingGuide && shouldShowServerWelcomeGuide({
        activeServerId: activeServer.id,
        activeChannelType: activeChannel?.channel_type,
        guide: activeOnboardingGuide,
        dismissed: welcomeGuideDismissed,
    }) ? (
        <ServerWelcomeGuide
            guide={activeOnboardingGuide}
            channels={channels}
            serverName={activeServer.name}
            onSelectChannel={(channelId) => {
                setActiveChannel(channelId)
                if (isMobileViewport) setMobileSidebarPanel('none')
            }}
            onJoinVoice={(channelId) => { void joinVoiceChannelFromNavigation(channelId) }}
            onDismiss={() => {
                dismissWelcomeGuide(activeServer.id)
                setWelcomeGuideDismissed(true)
            }}
        />
    ) : undefined

    const handleCreateChannel = async (e: FormEvent) => {
        e.preventDefault()
        if (!isLoggedIn || !activeServerId || !createChannelName.trim()) return
        const validationError = validateChannelNameInput(createChannelName)
        if (validationError) {
            setCreateChannelError(validationError)
            return
        }
        const normalizedCategory = createChannelCategory.trim() || 'GENERAL'
        const categoryValidation = validateCategoryNameInput(normalizedCategory)
        if (categoryValidation) {
            setCreateChannelError(categoryValidation)
            return
        }
        const descriptionValidation = validateChannelDescriptionInput(createChannelDescription)
        if (descriptionValidation) {
            setCreateChannelError(descriptionValidation)
            return
        }
        setCreateChannelError(null)
        try {
            const created = await channelApi.create(
                activeServerId,
                createChannelName.trim(),
                createChannelType,
                token,
                normalizedCategory,
                createChannelDescription.trim() || undefined,
            )
            const chs = await serverApi.channels(activeServerId, token)
            setChannels(chs)
            setChannelsForServer(activeServerId, chs)
            const categories = await channelApi.listCategories(activeServerId, token)
            setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
            setChannelServerMap((prev) => {
                const next = { ...prev }
                for (const ch of chs) next[ch.id] = ch.server_id
                return next
            })
            setShowCreateChannel(false)
            // A new text channel opens right away; a voice channel is not joined or opened.
            if (created.channel_type === 'text') setActiveChannel(created.id)
            setCreateChannelName('')
            setCreateChannelType('text')
            setCreateChannelCategory('')
            setCreateChannelDescription('')
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : t('Failed to create channel.')
            setCreateChannelError(message)
        }
    }

    const openCreateChannelModal = (category?: string) => {
        returnFocusToServerMenu()
        setCreateChannelError(null)
        setCreateChannelName('')
        setCreateChannelType('text')
        setCreateChannelCategory(category ?? '')
        setCreateChannelDescription('')
        setShowCreateChannel(true)
    }

    const openCreateCategoryModal = () => {
        returnFocusToServerMenu()
        setCreateCategoryError(null)
        setCreateCategoryName('')
        setShowCreateCategory(true)
    }

    const handleCreateCategory = async (e: FormEvent) => {
        e.preventDefault()
        if (!isLoggedIn || !activeServerId || !createCategoryName.trim()) return
        const validationError = validateCategoryNameInput(createCategoryName)
        if (validationError) {
            setCreateCategoryError(validationError)
            return
        }
        setCreateCategoryError(null)
        try {
            await channelApi.createCategory(activeServerId, createCategoryName.trim(), token)
            const categories = await channelApi.listCategories(activeServerId, token)
            setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
            setShowCreateCategory(false)
            setCreateCategoryName('')
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : t('Failed to create category.')
            setCreateCategoryError(message)
        }
    }

    const openRenameCategoryModal = (category: string) => {
        returnFocusToServerMenu()
        setRenameCategoryError(null)
        setRenameCategoryFrom(category)
        setRenameCategoryName(category)
        setShowRenameCategory(true)
    }

    const handleRenameCategory = async (e: FormEvent) => {
        e.preventDefault()
        if (!isLoggedIn || !activeServerId || !renameCategoryFrom || !renameCategoryName.trim()) return
        const nextName = renameCategoryName.trim()
        const validationError = validateCategoryNameInput(nextName)
        if (validationError) {
            setRenameCategoryError(validationError)
            return
        }
        setRenameCategoryError(null)
        try {
            await channelApi.renameCategory(activeServerId, renameCategoryFrom, nextName, token)
            const [chs, categories] = await Promise.all([
                serverApi.channels(activeServerId, token),
                channelApi.listCategories(activeServerId, token),
            ])
            setChannels(chs)
            setChannelsForServer(activeServerId, chs)
            setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
            setChannelServerMap((prev) => {
                const next = { ...prev }
                for (const ch of chs) next[ch.id] = ch.server_id
                return next
            })
            setShowRenameCategory(false)
            setRenameCategoryFrom(null)
            setRenameCategoryName('')
        } catch (err: unknown) {
            setRenameCategoryError(err instanceof Error ? err.message : t('Failed to rename category.'))
        }
    }

    /** Category that receives the deleted category's channels; `null` when no other category exists. */
    const resolveDeleteCategoryMoveTarget = useCallback(
        (categoryName: string): string | null => {
            const normalized = categoryName.trim().toLowerCase()
            const preferredGeneral = channelCategories.find(
                (name) => name.trim().toLowerCase() === 'general',
            )

            if (preferredGeneral && preferredGeneral.trim().toLowerCase() !== normalized) {
                return preferredGeneral
            }

            const firstOther = channelCategories.find(
                (name) => name.trim().toLowerCase() !== normalized,
            )
            return firstOther ?? null
        },
        [channelCategories],
    )

    const openRenameChannelModal = (channel: Channel) => {
        returnFocusToServerMenu()
        setRenameChannelError(null)
        setRenameChannelId(channel.id)
        setRenameChannelName(channel.name)
        setRenameChannelDescription(channel.description ?? '')
        setShowRenameChannel(true)
    }

    const handleRenameChannel = async (e: FormEvent) => {
        e.preventDefault()
        if (!isLoggedIn || !renameChannelId || !renameChannelName.trim()) return
        const validationError = validateChannelNameInput(renameChannelName)
        if (validationError) {
            setRenameChannelError(validationError)
            return
        }
        const descriptionValidation = validateChannelDescriptionInput(renameChannelDescription)
        if (descriptionValidation) {
            setRenameChannelError(descriptionValidation)
            return
        }
        setRenameChannelError(null)
        try {
            await channelApi.rename(
                renameChannelId,
                renameChannelName.trim(),
                token,
                undefined,
                renameChannelDescription.trim() || undefined,
            )
            if (!activeServerId) return
            const chs = await serverApi.channels(activeServerId, token)
            setChannels(chs)
            setChannelsForServer(activeServerId, chs)
            setChannelServerMap((prev) => {
                const next = { ...prev }
                for (const ch of chs) next[ch.id] = ch.server_id
                return next
            })
            setShowRenameChannel(false)
            setRenameChannelId(null)
            setRenameChannelName('')
            setRenameChannelDescription('')
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : t('Failed to rename channel.')
            setRenameChannelError(message)
        }
    }

    const handleDeleteChannel = async (channel: Channel) => {
        if (!isLoggedIn || !activeServerId) return
        const previousChannels = channels
        const newChs = previousChannels.filter((c) => c.id !== channel.id)
        setChannels(newChs)
        setChannelsForServer(activeServerId, newChs)
        setChannelServerMap((prev) => {
            const next = { ...prev }
            delete next[channel.id]
            return next
        })
        if (activeChannelId === channel.id) {
            const nextText = newChs.find((c) => c.channel_type === 'text')
            setActiveChannel(nextText?.id ?? newChs[0]?.id ?? null)
        }
        try {
            await channelApi.delete(channel.id, token)
            const chs = await serverApi.channels(activeServerId, token)
            setChannels(chs)
            setChannelsForServer(activeServerId, chs)
            const categories = await channelApi.listCategories(activeServerId, token)
            setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
            setChannelServerMap((prev) => {
                const next = { ...prev }
                for (const ch of chs) next[ch.id] = ch.server_id
                return next
            })
        } catch (err) {
            setChannels(previousChannels)
            setChannelsForServer(activeServerId, previousChannels)
            setChannelServerMap((prev) => {
                const next = { ...prev }
                for (const ch of previousChannels) next[ch.id] = ch.server_id
                return next
            })
            if (activeChannelId === channel.id) setActiveChannel(channel.id)
            pushToast({
                level: 'error',
                title: t('Failed to delete channel'),
                message: err instanceof Error ? err.message : t('Could not delete channel'),
            })
        } finally {
            setDeleteChannelConfirm(null)
        }
    }

    const orderedChannelIds = (source: Channel[]) =>
        [...source]
            .sort(compareChannelsForSidebar)
            .map((c) => c.id)

    const handleReorderChannels = async (
        draggedChannelId: string,
        targetChannelId: string,
        position: 'before' | 'after',
    ) => {
        if (!isLoggedIn || !activeServerId) return
        const dragged = channels.find((c) => c.id === draggedChannelId)
        const target = channels.find((c) => c.id === targetChannelId)
        if (!dragged || !target) return
        if (dragged.channel_type !== target.channel_type) return

        const previous = [...channels]
        const targetCategory = target.category ?? 'Channels'
        const shouldMoveCategory = (dragged.category ?? 'Channels') !== targetCategory

        const ordered = [...channels].sort(compareChannelsForSidebar)
        const withoutDragged = ordered.filter((c) => c.id !== draggedChannelId)
        const targetIndex = withoutDragged.findIndex((c) => c.id === targetChannelId)
        if (targetIndex < 0) return

        const moved = ordered.find((c) => c.id === draggedChannelId)
        if (!moved) return

        const insertIndex = position === 'before' ? targetIndex : targetIndex + 1
        withoutDragged.splice(insertIndex, 0, {
            ...moved,
            category: shouldMoveCategory ? targetCategory : moved.category,
        })

        const positionByCategory = new Map<string, number>()
        const nextChannels = withoutDragged.map((channel) => {
            const category = channel.category ?? 'Channels'
            const nextPosition = positionByCategory.get(category) ?? 0
            positionByCategory.set(category, nextPosition + 1)
            if (channel.position === nextPosition) return channel
            return { ...channel, position: nextPosition }
        })

        setChannels(nextChannels)
        setChannelsForServer(activeServerId, nextChannels)
        try {
            if (shouldMoveCategory) {
                await channelApi.rename(
                    dragged.id,
                    dragged.name,
                    token,
                    targetCategory,
                    dragged.description ?? undefined,
                )
            }
            await channelApi.reorder(activeServerId, orderedChannelIds(nextChannels), token)
            const chs = await serverApi.channels(activeServerId, token)
            setChannels(chs)
            setChannelsForServer(activeServerId, chs)
        } catch (err) {
            console.error('Failed to reorder channels:', err)
            setChannels(previous)
            setChannelsForServer(activeServerId, previous)
        }
    }

    const handleMoveChannelToCategory = async (
        draggedChannelId: string,
        targetCategory: string,
        placement: 'start' | 'end' = 'end',
    ) => {
        if (!isLoggedIn || !activeServerId) return
        const dragged = channels.find((c) => c.id === draggedChannelId)
        if (!dragged) return
        const currentCategory = dragged.category ?? 'Channels'
        if (currentCategory === targetCategory) return

        const previous = [...channels]
        const movedBase = channels.map((ch) =>
            ch.id === draggedChannelId
                ? {
                    ...ch,
                    category: targetCategory,
                    position: placement === 'start' ? -1 : Number.MAX_SAFE_INTEGER,
                }
                : ch,
        )
        const sortedByCategory = [...movedBase].sort(compareChannelsForSidebar)
        const positionByCategory = new Map<string, number>()
        const nextChannels = sortedByCategory.map((ch) => {
            const cat = ch.category ?? 'Channels'
            const nextPos = positionByCategory.get(cat) ?? 0
            positionByCategory.set(cat, nextPos + 1)
            if (ch.position === nextPos) return ch
            return { ...ch, position: nextPos }
        })

        setChannels(nextChannels)
        setChannelsForServer(activeServerId, nextChannels)
        try {
            await channelApi.rename(dragged.id, dragged.name, token, targetCategory, dragged.description ?? undefined)
            await channelApi.reorder(activeServerId, orderedChannelIds(nextChannels), token)
            const chs = await serverApi.channels(activeServerId, token)
            setChannels(chs)
            setChannelsForServer(activeServerId, chs)
        } catch (err) {
            console.error('Failed to move channel to category:', err)
            setChannels(previous)
            setChannelsForServer(activeServerId, previous)
        }
    }

    const handleReorderCategories = async (
        draggedCategory: string,
        targetCategory: string,
        position: 'before' | 'after',
    ) => {
        if (!isLoggedIn || !activeServerId) return
        if (draggedCategory === targetCategory) return
        const derivedFromChannels = Array.from(
            new Set(
                channels
                    .map((c) => c.category?.trim())
                    .filter((c): c is string => !!c),
            ),
        )
        const baseCategories = Array.from(new Set([...channelCategories, ...derivedFromChannels]))
        const next = baseCategories.filter((c) => c !== draggedCategory)
        const targetIndex = next.findIndex((c) => c === targetCategory)
        if (targetIndex < 0) return
        const insertIndex = position === 'before' ? targetIndex : targetIndex + 1
        next.splice(insertIndex, 0, draggedCategory)
        setChannelCategoriesForServer(activeServerId, next)
        try {
            await channelApi.reorderCategories(activeServerId, next, token)
        } catch (err) {
            console.error('Failed to reorder categories:', err)
            const categories = await channelApi.listCategories(activeServerId, token).catch(() => [])
            setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
        }
    }

    // ─── Render ────────────────────────────────

    return (
        <div className={`app-layout ${mobileSidebarPanel === 'channels' ? 'app-layout--mobile-sidebar-open' : ''}`}>
            {!skipServerSidebar && (
                <ServerSidebar
                    onCreateServer={openCreateModal}
                    onJoinServer={openJoinModal}
                    onOpenServerSettings={openServerSettings}
                />
            )}
            <ChannelSidebar
                loading={serverRouteLoading || (!activeServerId && serversLoading)}
                onOpenServerSettings={activeServerId ? () => openServerSettings(activeServerId) : undefined}
                inviteLink={activeServerInviteLink || undefined}
                onOpenCreateChannel={openCreateChannelModal}
                onOpenCreateCategory={openCreateCategoryModal}
                onOpenCategoryPermissions={isActiveServerOwner ? (category) => { returnFocusToServerMenu(); setCategoryPermissionsTarget(category) } : undefined}
                onRenameCategory={openRenameCategoryModal}
                onDeleteCategory={(category) => {
                    setDeleteCategoryError(null)
                    setDeleteCategoryConfirm(category)
                }}
                onReorderCategories={handleReorderCategories}
                onMoveChannelToCategory={handleMoveChannelToCategory}
                channelCategories={channelCategories}
                canManageChannels={canManageChannels}
                unreadByChannel={serverUnreadByChannel}
                mentionByChannel={serverMentionsByChannel}
                voiceControls={voiceControls}
                onRenameChannel={openRenameChannelModal}
                onOpenChannelPermissions={isActiveServerOwner ? (channel) => { returnFocusToServerMenu(); setChannelSettingsTarget(channel) } : undefined}
                onDeleteChannel={(channel) => setDeleteChannelConfirm(channel)}
                onReorderChannels={handleReorderChannels}
            />
            {mobileSidebarPanel === 'channels' && (
                <button
                    type="button"
                    className="mobile-sidebar-backdrop"
                    aria-label={t('Close channel sidebar')}
                    onClick={() => setMobileSidebarPanel('none')}
                />
            )}
            {activeChannel?.channel_type === 'voice' && !(isNarrowViewport && voiceChatOpen) && (
                <VoiceChannelView
                    channel={activeChannel}
                    currentUserId={user?.id ?? null}
                    chatOpen={voiceChatOpen}
                    onToggleChat={() => setOpenVoiceChat(voiceChatOpen ? null : activeChannel.id)}
                    onOpenMembers={() => {
                        if (isMobileViewport) setShowMobileMemberSheet(true)
                        else if (voiceChatOpen) {
                            // The chat is in the place of the member list.
                            setOpenVoiceChat(null)
                            if (!memberPanelOpen) toggleMemberPanel()
                        } else toggleMemberPanel()
                    }}
                    memberPanelOpen={isMobileViewport ? undefined : isMemberListOpen && !voiceChatOpen}
                    onOpenChannelList={isMobileViewport && activeServerId ? () => setMobileSidebarPanel('channels') : undefined}
                />
            )}
            {(activeChannel?.channel_type !== 'voice' || voiceChatOpen) && <ChatArea
                activeChannel={activeChannel}
                loading={serverRouteLoading || (!activeServerId && serversLoading) || (!!chatChannelId && !olderMessagesReady && displayedChannelMessages.length === 0)}
                messages={displayedChannelMessages}
                unreadDividerCount={channelUnreadDividerCount}
                draftAttachments={attachmentDrafts.attachments}
                messageInput={messageInput}
                topContent={welcomeGuideNode}
                onPickAttachments={attachmentDrafts.add}
                onRemoveAttachment={attachmentDrafts.remove}
                onRetryAttachment={attachmentDrafts.retry}
                onMessageInputChange={handleMessageInputChange}
                onSendMessage={handleSendMessage}
                onRetryMessage={handleRetryMessage}
                onDeleteMessage={(messageId) => {
                    if (isUnsentMessageId(messageId)) discardUnsentMessage(messageId)
                    else setDeleteMessageConfirmId(messageId)
                }}
                onReportMessage={openMessageReport}
                onMarkUnread={handleMarkUnread}
                unreadDividerResetKey={unreadDividerResetKey}
                onReplyToMessage={handleReplyToMessage}
                replyingTo={replyingTo}
                onCancelReply={() => setReplyingTo(null)}
                editingMessageId={editingMessageId}
                editingContent={editingContent}
                onEditMessage={(msg) => {
                    setEditingMessageId(msg.id)
                    setEditingContent(msg.contentToEdit ?? msg.content)
                    setEditingReplyQuotePart(msg.replyQuotePart ?? null)
                }}
                onEditingContentChange={setEditingContent}
                onSaveEdit={handleSaveEdit}
                onCancelEdit={handleCancelEdit}
                currentUserId={user?.id ?? null}
                canModerate={canManageMessages}
                mentionUsers={members.map((member) => ({
                    user_id: member.user_id,
                    username: member.username,
                    avatar_url: member.avatar_url,
                    status: member.status,
                }))}
                isViewActive={isViewActive}
                hasMoreOlder={olderMessagesReady && hasMoreOlder}
                loadingOlder={loadingOlder}
                onLoadOlder={loadOlderMessages}
                searchQuery={channelSearch}
                onSearchChange={setChannelSearch}
                pinnedMessages={channelPins}
                onGoToPinnedMessage={handleJumpToPinnedMessage}
                searchResults={channelSearchState.results}
                searchError={channelSearchState.error}
                onRetrySearch={channelSearchState.retry}
                searchScopeLabel={searchWholeServer && activeServer ? activeServer.name : activeChannel ? channelLabel(activeChannel) : t('this channel')}
                searchOptions={activeChannel ? {
                    days: searchDays,
                    onDaysChange: setSearchDays,
                    scope: {
                        channelLabel: channelLabel(activeChannel),
                        wholeServer: searchWholeServer,
                        onChange: setSearchWholeServer,
                        labelOf: (channelId) => {
                            const channel = channels.find((entry) => entry.id === channelId)
                            return channel && channelLabel(channel)
                        },
                    },
                } : undefined}
                onGoToSearchResult={(messageId, channelId) => {
                    if (!channelId || channelId === chatChannelId) {
                        void handleJumpToPinnedMessage(messageId, 'search')
                        return
                    }
                    keepSearchRef.current = !isNarrowViewport
                    openChannelChat(channelId)
                    setPendingMessageJump({ channelId, messageId })
                }}
                searchJumpingMessageId={pinnedJumpLoadingId}
                pinnedJumpLoadingId={pinnedJumpLoadingId}
                onReturnToLatest={historyWindow.historical ? () => { void showLatestMessages() } : undefined}
                newSinceHistoricalCount={historyWindow.newCount}
                loadingNewer={historyWindow.loadingNewer}
                onLoadNewer={historyWindow.loadNewer}
                returningToLatest={historyWindow.returning}
                jumpToMessageId={pinnedJumpTargetId}
                onJumpToMessageHandled={handlePinnedJumpVisible}
                onPinMessage={canManagePins ? handlePinChannelMessage : undefined}
                onUnpinMessage={canManagePins ? handleUnpinChannelMessage : undefined}
                onToggleReaction={canSendMessages ? handleToggleChannelReaction : undefined}
                onRemoveLinkPreviews={handleRemoveLinkPreviews}
                canSendMessages={canSendMessages}
                composerBlockedMessage={composerBlockedMessage}
                showMemberSheetButton={!!activeServerId && !voiceChatOpen}
                onCloseVoiceChat={voiceChatOpen ? () => setOpenVoiceChat(null) : undefined}
                onOpenMemberSheet={isMobileViewport ? () => setShowMobileMemberSheet(true) : toggleMemberPanel}
                memberPanelOpen={isMobileViewport ? undefined : isMemberListOpen}
                onOpenInviteLink={(code) => navigate(ROUTES.invite(code))}
                onOpenChannelList={isMobileViewport && activeServerId ? () => setMobileSidebarPanel('channels') : undefined}
                emptyStateDescription={activeServer
                    ? isSoloServer
                        ? t('You are the first member here. Share the invite link or send the first message to get the server moving.')
                        : t('This channel is quiet for now. Send the first message to get things moving.')
                    : undefined}
                emptyStateActions={!activeServerId && servers.length === 0 ? [
                    { label: t('Create a server'), onClick: () => openCreateModal() },
                    { label: t('Join with an invite'), onClick: () => openJoinModal(), variant: 'secondary' },
                ] : activeServer && isSoloServer ? [
                    {
                        label: emptyInviteCopied ? t('Copied') : t('Copy invite'),
                        onClick: copyActiveServerInvite,
                    },
                ] : undefined}
            />}
            <MemberSidebar
                collapsed={!isMobileViewport && (!isMemberListOpen || voiceChatOpen)}
            />
            {showMobileMemberSheet && isMobileViewport && createPortal(
                <>
                    <button
                        type="button"
                        className="mobile-member-sheet-backdrop"
                        aria-label={t('Close members panel')}
                        onClick={() => setShowMobileMemberSheet(false)}
                    />
                    <aside
                        className="mobile-member-sheet"
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('Server members')}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <header className="mobile-member-sheet-header">
                            <div className="mobile-member-sheet-copy">
                                <h3>{t('Members')}</h3>
                                <p>{members.length === 1 ? t('{{count}} member', { count: members.length }) : t('{{count}} members', { count: members.length })}</p>
                            </div>
                            <button
                                type="button"
                                className="mobile-member-sheet-close"
                                onClick={() => setShowMobileMemberSheet(false)}
                                aria-label={t('Close members panel')}
                            >
                                <X size={16} />
                            </button>
                        </header>
                        <MemberSidebar
                            variant="sheet"
                        />
                    </aside>
                </>,
                document.body,
            )}

            {createPortal(
                <>
                    <ServerCreationDialogs
                      activeServerId={activeServerId}
                      channelCategorySuggestions={channelCategorySuggestions}
                      channelDialogReturnFocusRef={channelDialogReturnFocusRef}
                      createCategoryError={createCategoryError}
                      createCategoryName={createCategoryName}
                      createChannelCategory={createChannelCategory}
                      createChannelDescription={createChannelDescription}
                      createChannelError={createChannelError}
                      createChannelName={createChannelName}
                      createChannelType={createChannelType}
                      createServerError={createServerError}
                      createServerRequestIdRef={createServerRequestIdRef}
                      handleCreateCategory={handleCreateCategory}
                      handleCreateChannel={handleCreateChannel}
                      handleCreateServer={handleCreateServer}
                      handleJoinServer={handleJoinServer}
                      handleRenameChannel={handleRenameChannel}
                      inviteCode={inviteCode}
                      isCreatingServer={isCreatingServer}
                      isJoiningServer={isJoiningServer}
                      isMobileViewport={isMobileViewport}
                      joinRules={joinRules}
                      joinServerError={joinServerError}
                      newServerDescription={newServerDescription}
                      newServerName={newServerName}
                      renameChannelDescription={renameChannelDescription}
                      renameChannelError={renameChannelError}
                      renameChannelName={renameChannelName}
                      serverDialogRef={serverDialogRef}
                      setCreateCategoryError={setCreateCategoryError}
                      setCreateCategoryName={setCreateCategoryName}
                      setCreateChannelCategory={setCreateChannelCategory}
                      setCreateChannelDescription={setCreateChannelDescription}
                      setCreateChannelError={setCreateChannelError}
                      setCreateChannelName={setCreateChannelName}
                      setCreateChannelType={setCreateChannelType}
                      setCreateServerError={setCreateServerError}
                      setInviteCode={setInviteCode}
                      setJoinRules={setJoinRules}
                      setJoinServerError={setJoinServerError}
                      setNewServerDescription={setNewServerDescription}
                      setNewServerName={setNewServerName}
                      setRenameChannelDescription={setRenameChannelDescription}
                      setRenameChannelError={setRenameChannelError}
                      setRenameChannelId={setRenameChannelId}
                      setRenameChannelName={setRenameChannelName}
                      setShowCreateCategory={setShowCreateCategory}
                      setShowCreateChannel={setShowCreateChannel}
                      setShowCreateServer={setShowCreateServer}
                      setShowJoinServer={setShowJoinServer}
                      setShowRenameChannel={setShowRenameChannel}
                      showCreateCategory={showCreateCategory}
                      showCreateChannel={showCreateChannel}
                      showCreateServer={showCreateServer}
                      showJoinServer={showJoinServer}
                      showRenameChannel={showRenameChannel}
                    />

                    {activeServer && serverSettings?.serverId === activeServer.id && (
                        <ServerSettingsWindow
                            key={activeServer.id}
                            server={activeServer}
                            members={members}
                            channels={channels}
                            permissions={activePerms}
                            place={serverSettings.place}
                            compact={isMobileViewport}
                            returnFocusRef={serverSettingsReturnFocusRef}
                            onClose={() => setServerSettings(null)}
                            onOpenMessage={(report) => {
                                if (!report.channel_id || !report.message_id) return
                                setServerSettings(null)
                                setActiveChannel(report.channel_id)
                                openChannelChat(report.channel_id)
                                setPendingMessageJump({ channelId: report.channel_id, messageId: report.message_id })
                            }}
                            onGuideSaved={(guide) => {
                                setActiveOnboardingGuide(guide)
                                if (guide.enabled) setWelcomeGuideDismissed(isWelcomeGuideDismissed(activeServer.id))
                            }}
                        />
                    )}
                    <ServerConfirmDialogs
                      activeServerId={activeServerId}
                      categoryPermissionsTarget={categoryPermissionsTarget}
                      channelDialogReturnFocusRef={channelDialogReturnFocusRef}
                      channelSettingsTarget={channelSettingsTarget}
                      channels={channels}
                      closeReportDialog={closeReportDialog}
                      deleteCategoryConfirm={deleteCategoryConfirm}
                      deleteCategoryError={deleteCategoryError}
                      deleteChannelConfirm={deleteChannelConfirm}
                      deleteMessageConfirmId={deleteMessageConfirmId}
                      handleDeleteChannel={handleDeleteChannel}
                      handleDeleteMessage={handleDeleteMessage}
                      handleRenameCategory={handleRenameCategory}
                      handleSubmitReport={handleSubmitReport}
                      isActiveServerOwner={isActiveServerOwner}
                      isMobileViewport={isMobileViewport}
                      renameCategoryError={renameCategoryError}
                      renameCategoryName={renameCategoryName}
                      reportDetails={reportDetails}
                      reportReason={reportReason}
                      reportSubmitting={reportSubmitting}
                      reportTarget={reportTarget}
                      resolveDeleteCategoryMoveTarget={resolveDeleteCategoryMoveTarget}
                      setCategoryPermissionsTarget={setCategoryPermissionsTarget}
                      setChannelCategoriesForServer={setChannelCategoriesForServer}
                      setChannelSettingsTarget={setChannelSettingsTarget}
                      setChannels={setChannels}
                      setChannelsForServer={setChannelsForServer}
                      setDeleteCategoryConfirm={setDeleteCategoryConfirm}
                      setDeleteCategoryError={setDeleteCategoryError}
                      setDeleteChannelConfirm={setDeleteChannelConfirm}
                      setDeleteMessageConfirmId={setDeleteMessageConfirmId}
                      setRenameCategoryError={setRenameCategoryError}
                      setRenameCategoryFrom={setRenameCategoryFrom}
                      setRenameCategoryName={setRenameCategoryName}
                      setReportDetails={setReportDetails}
                      setReportReason={setReportReason}
                      setShowRenameCategory={setShowRenameCategory}
                      showRenameCategory={showRenameCategory}
                      token={token}
                    />
                </>,
                document.body
            )}
        </div>
    )
}
