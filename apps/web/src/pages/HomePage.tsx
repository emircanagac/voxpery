import type { StatusMessage } from '../types'
import { t } from '../i18n'
import type { SocialContextMenu } from './homeSocialModel'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router'
import { Clock3, MessageCircle, Pin, Plus, Users, X } from 'lucide-react'
import {
  attachmentApi,
  dmApi,
  friendApi,
  serverApi,
  type DmChannel,
  type Friend,
  type FriendRequest,
  type MessageWithAuthor,
} from '../api'
import AvatarImage from '../components/AvatarImage'
import StatusMessageText from '../components/StatusMessageText'
import SocialInfoPanel from '../components/SocialInfoPanel'
import '../styles/friends.css'
import useViewportMenu from '../useViewportMenu'
import type { StatusValue } from '../components/StatusIcon'
import { useShallow } from 'zustand/react/shallow'
import { useAuthStore } from '../stores/auth'
import { useMessageSearch } from '../hooks/useMessageSearch'
import { useAppStore } from '../stores/app'
import { useSocketStore } from '../stores/socket'
import { useToastStore } from '../stores/toast'
import { MAX_CHAT_ATTACHMENT_BYTES, getMaxChatAttachmentMb } from '../attachments'
import {
  applyUploadedDraftAttachments,
  createUploadingDraftAttachments,
  getUploadedDraftAttachments,
  hasPendingDraftAttachments,
  markDraftAttachmentsFailed,
  setDraftAttachmentUploading,
  type DraftAttachmentItem,
} from '../draftAttachments'
import { applyIncomingMessage, enqueueMessageSend, mergeLatestPageWithHistory, reconcileConfirmedMessage, withoutFailedDuplicates } from '../messageResilience'
import { rememberProfileUpdate, withAuthorsFrom, withUpdatedAuthor, type AuthorProfileUpdate } from '../messageAuthors'
import { withPinUpdate } from '../messagePins'
import {
  clearMessageDraftIfUnchanged,
  readMessageDraft,
  saveMessageDraft,
} from '../messageDrafts'
import { type SocialView, getPersistedSocialView, setPersistedSocialView } from '../socialView'
import { formatBadgeCount } from '../formatUnreadBadgeCount'
import { countMessageCharacters, MESSAGE_MAX_CHARACTERS } from '../messageLength'
import { ROUTES } from '../routes'
import {
  type FriendsFilter,
  getVisibleFriendsForFilter,
  sortDmChannels,
  touchDmChannelActivity,
  upsertDmChannel,
} from '../friendsList'
import {
  getCachedDmMessages,
  loadDmMessagesOnce,
  setCachedDmMessages,
  updateCachedDmMessages,
  type CachedDmMessage,
} from '../dmMessageCache'
import { isAppBackgrounded } from '../pushNotifications'
import {
  readDmNotificationAnchor,
  type DmNotificationAnchor,
} from '../dmNotificationNavigation'
import { createSecureId } from '../secureId'
import MemberProfileDialog, { type MemberProfileMember } from '../components/MemberProfileDialog'
import { groupDmApi } from '../api/groupDms'
import DmFriendPicker, { MAX_GROUP_DM_MEMBERS } from '../components/DmFriendPicker'
import GroupDmSettingsDialog from '../components/GroupDmSettingsDialog'
import ModalSurface from '../components/ModalSurface'
import HomeContextMenu from './HomeContextMenu'
import HomeSocialContent from './HomeSocialContent'
import { applyMessageUpdate } from '../messageUpdates'
import { applyProfileFields } from '../knownProfiles'
import { useComposerFocusAfterClose } from '../messageComposerFocus'

function isDmAccessForbidden(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.includes('No access') || msg.includes('403') || msg.includes('Forbidden')
}

type UiDmMessage = CachedDmMessage

/** Older pages (50 messages each) loaded at most when jumping to a direct message search result. */
const DM_SEARCH_JUMP_MAX_PAGES = 20

export default function HomePage({ isMessagesView = true }: { isMessagesView?: boolean }) {
  const { token, user } = useAuthStore()
  const userId = user?.id ?? null
  const { subscribe, onReconnect } = useSocketStore()
  const {
    servers: storeServers,
    setServersLoading,
    setServers,
    setActiveServer,
    dmUnread,
    clearDmUnread,
    activeDmChannelId,
    setActiveDmChannelId,
    setDmChannelIds,
    setIncomingRequestCount,
    friends: storeFriends,
    dmChannels: storeDmChannels,
    socialDataReady,
    setFriends: setStoreFriends,
    setDmChannels: setStoreDmChannels,
    setSocialDataReady,
    setDmUnreadFromChannels,
    mobileSidebarPanel,
    setMobileSidebarPanel,
  } = useAppStore(
    useShallow((s) => ({
      servers: s.servers,
      setServersLoading: s.setServersLoading,
      setServers: s.setServers,
      setActiveServer: s.setActiveServer,
      dmUnread: s.dmUnread,
      clearDmUnread: s.clearDmUnread,
      activeDmChannelId: s.activeDmChannelId,
      setActiveDmChannelId: s.setActiveDmChannelId,
      setDmChannelIds: s.setDmChannelIds,
      setIncomingRequestCount: s.setIncomingRequestCount,
      friends: s.friends,
      dmChannels: s.dmChannels,
      socialDataReady: s.socialDataReady,
      setFriends: s.setFriends,
      setDmChannels: s.setDmChannels,
      setSocialDataReady: s.setSocialDataReady,
      setDmUnreadFromChannels: s.setDmUnreadFromChannels,
      mobileSidebarPanel: s.mobileSidebarPanel,
      setMobileSidebarPanel: s.setMobileSidebarPanel,
    }))
  )
  const navigate = useNavigate()
  const location = useLocation()
  const routeDmNotificationAnchor = readDmNotificationAnchor(location.state)
  const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s)
  const pushToast = useToastStore((s) => s.pushToast)

  const [view, setView] = useState<SocialView>('friends')
  const isDmConversationVisible = isMessagesView && location.pathname === ROUTES.dm && view === 'dm'
  const [friendsFilter, setFriendsFilter] = useState<FriendsFilter>('online')
  const [friendsSearch, setFriendsSearch] = useState('')
  const friendsSearchRef = useRef<HTMLInputElement>(null)
  const addFriendInputRef = useRef<HTMLInputElement>(null)
  const focusAddFriendRef = useRef(false)
  const [socialBootstrapLoading, setSocialBootstrapLoading] = useState(() => !useAppStore.getState().socialDataReady)
  const [incomingRequests, setIncomingRequests] = useState<FriendRequest[]>([])
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequest[]>([])
  const [addFriendUsername, setAddFriendUsername] = useState('')
  const [addFriendMessage, setAddFriendMessage] = useState<{ text: string; tone: 'success' | 'error' } | null>(null)
  const [sendingFriendRequest, setSendingFriendRequest] = useState(false)
  const sendingFriendRequestRef = useRef(false)
  const [pendingRequestIds, setPendingRequestIds] = useState<ReadonlySet<string>>(new Set())
  const pendingRequestIdsRef = useRef<ReadonlySet<string>>(pendingRequestIds)
  const [removeFriendTarget, setRemoveFriendTarget] = useState<Friend | null>(null)
  const [removingFriend, setRemovingFriend] = useState(false)
  const [openingDmPeerId, setOpeningDmPeerId] = useState<string | null>(null)
  const [newDmPickerOpen, setNewDmPickerOpen] = useState(false)
  const [groupDmDialog, setGroupDmDialog] = useState<{ kind: 'settings' | 'add'; channelId: string } | null>(null)
  const [groupDmBusy, setGroupDmBusy] = useState(false)
  const newDmButtonRef = useRef<HTMLButtonElement | null>(null)
  const [updatingDmPreferenceId, setUpdatingDmPreferenceId] = useState<string | null>(null)
  const [socialContextMenu, setSocialContextMenu] = useState<SocialContextMenu | null>(null)
  const [profileCard, setProfileCard] = useState<MemberProfileMember | null>(null)
  const [pendingDmNotificationAnchor, setPendingDmNotificationAnchor] = useState<DmNotificationAnchor | null>(null)
  const pendingDmNotificationAnchorRef = useRef<DmNotificationAnchor | null>(null)
  const isMobileSocialSidebarOpen = mobileSidebarPanel === 'social'
  const friends = storeFriends
  const dmChannels = storeDmChannels
  const showSocialBootstrapLoading = socialBootstrapLoading && !socialDataReady

  const openDirectMessage = useCallback(async (peerId: string) => {
    if (!user || peerId === user.id || openingDmPeerId) return
    setOpeningDmPeerId(peerId)
    try {
      const channel = await dmApi.getOrCreateChannel(peerId, token)
      const nextChannels = upsertDmChannel(useAppStore.getState().dmChannels, channel)
      setStoreDmChannels(nextChannels)
      setDmChannelIds(nextChannels.map((dmChannel) => dmChannel.id))
      setActiveDmChannelId(channel.id)
      clearDmUnread(channel.id)
      setView('dm')
      setPersistedSocialView('dm')
      navigate(ROUTES.dm, { replace: true, state: {} })
    } catch (err) {
      pushToast({
        level: 'error',
        title: t('DM failed'),
        message: err instanceof Error ? err.message : t('Could not open direct message.'),
      })
      navigate(ROUTES.home, { replace: true, state: {} })
    } finally {
      setOpeningDmPeerId(null)
    }
  }, [clearDmUnread, navigate, openingDmPeerId, pushToast, setActiveDmChannelId, setDmChannelIds, setStoreDmChannels, token, user])

  const applyDmChannel = useCallback((channel: DmChannel) => {
    const nextChannels = upsertDmChannel(useAppStore.getState().dmChannels, channel)
    setStoreDmChannels(nextChannels)
    setDmChannelIds(nextChannels.map((dmChannel) => dmChannel.id))
  }, [setDmChannelIds, setStoreDmChannels])

  const runGroupDmAction = useCallback(async (title: string, action: () => Promise<void>) => {
    if (groupDmBusy) return
    setGroupDmBusy(true)
    try {
      await action()
    } catch (err) {
      pushToast({
        level: 'error',
        title,
        message: err instanceof Error ? err.message : t('Please try again.'),
      })
    } finally {
      setGroupDmBusy(false)
    }
  }, [groupDmBusy, pushToast])

  // One friend opens (or reuses) the direct message; several start a group.
  const handleNewDmSubmit = useCallback(async (selectedIds: string[], groupName: string) => {
    if (selectedIds.length === 1) {
      setNewDmPickerOpen(false)
      setMobileSidebarPanel('none')
      await openDirectMessage(selectedIds[0])
      return
    }
    await runGroupDmAction(t('Group failed'), async () => {
      const channel = await groupDmApi.create(selectedIds, groupName || null, token)
      applyDmChannel(channel)
      setNewDmPickerOpen(false)
      setMobileSidebarPanel('none')
      setActiveDmChannelId(channel.id)
      setView('dm')
      setPersistedSocialView('dm')
      navigate(ROUTES.dm, { replace: true, state: {} })
    })
  }, [applyDmChannel, navigate, openDirectMessage, runGroupDmAction, setActiveDmChannelId, setMobileSidebarPanel, token])

  const handleLeaveGroupDm = useCallback(async (channelId: string) => {
    if (!user) return
    await runGroupDmAction(t('Leave failed'), async () => {
      await groupDmApi.removeMember(channelId, user.id, token)
      const nextChannels = useAppStore.getState().dmChannels.filter((channel) => channel.id !== channelId)
      setStoreDmChannels(nextChannels)
      setDmChannelIds(nextChannels.map((channel) => channel.id))
      setGroupDmDialog(null)
      if (useAppStore.getState().activeDmChannelId === channelId) {
        setView('friends')
        setActiveDmChannelId(null)
        setPersistedSocialView('friends')
        navigate(ROUTES.home)
      }
    })
  }, [navigate, runGroupDmAction, setActiveDmChannelId, setDmChannelIds, setStoreDmChannels, token, user])

  // Social paths (/social and /social/dm): restore last social tab and optional deep-linked DM.
  useEffect(() => {
    const isSocialRoute = location.pathname === ROUTES.home || location.pathname === ROUTES.dm
    if (!isSocialRoute) return
    const notificationAnchor = routeDmNotificationAnchor
    if (notificationAnchor) {
      const channel = dmChannels.find((candidate) => candidate.id === notificationAnchor.channelId)
      if (!channel) return
      pendingDmNotificationAnchorRef.current = notificationAnchor
      setPendingDmNotificationAnchor(notificationAnchor)
      setDmSearch('')
      setActiveDmChannelId(channel.id)
      setView('dm')
      setPersistedSocialView('dm')
      navigate(ROUTES.dm, { replace: true, state: {} })
      return
    }
    const openDmUserId = (location.state as { openDmUserId?: string } | null)?.openDmUserId
    if (openDmUserId) {
      const channel = isUuid(openDmUserId)
        ? dmChannels.find((c) => c.peer_id === openDmUserId)
        : dmChannels.find((c) => !c.is_group && c.peer_username === decodeURIComponent(openDmUserId))
      if (channel) {
        setActiveDmChannelId(channel.id)
        setView('dm')
        setPersistedSocialView('dm')
        clearDmUnread(channel.id)
        navigate(ROUTES.dm, { replace: true, state: {} })
      } else if (isUuid(openDmUserId)) {
        void openDirectMessage(openDmUserId)
      } else {
        navigate(ROUTES.home, { replace: true, state: {} })
      }
      return
    }
    const persistedSocialView = getPersistedSocialView()
    if (persistedSocialView === 'dm' && activeDmChannelId) {
      setView('dm')
      if (location.pathname !== ROUTES.dm) {
        navigate(ROUTES.dm, { replace: true })
      }
      return
    }
    if (location.pathname === ROUTES.dm) {
      navigate(ROUTES.home, { replace: true })
    }
    setView('friends')
  }, [location.pathname, location.state, routeDmNotificationAnchor, activeDmChannelId, dmChannels, setActiveDmChannelId, clearDmUnread, navigate, openDirectMessage])

  const voxperyServer = useMemo(
    () => storeServers.find((s) => s.invite_code === 'voxpery' || s.name === 'Voxpery') ?? null,
    [storeServers],
  )
  const [dmMessages, setDmMessages] = useState<UiDmMessage[]>([])
  const [dmHasMoreOlder, setDmHasMoreOlder] = useState(false)
  const [dmLoadingOlder, setDmLoadingOlder] = useState(false)
  const dmOlderRequestRef = useRef<object | null>(null)
  const activeDmUnread = useAppStore((state) => activeDmChannelId ? state.dmUnread[activeDmChannelId] ?? 0 : 0)
  const latestDmMessageId = dmMessages.at(-1)?.id
  const [dmUnreadDividerCount, setDmUnreadDividerCount] = useState(0)
  const [dmConversationReady, setDmConversationReady] = useState(false)
  const [dmConversationRefreshedChannelId, setDmConversationRefreshedChannelId] = useState<string | null>(null)
  const [dmInput, setDmInput] = useState('')
  const [dmSearch, setDmSearch] = useState('')
  const { results: dmSearchResults, error: dmSearchError, retry: retryDmSearch, setResults: setDmSearchResults } = useMessageSearch(
    user ? activeDmChannelId : null,
    dmSearch,
    (channelId, q) => dmApi.searchMessages(channelId, q, token),
  )
  const [dmPins, setDmPins] = useState<MessageWithAuthor[]>([])
  const [editingDmMessageId, setEditingDmMessageId] = useState<string | null>(null)
  const [editingDmContent, setEditingDmContent] = useState('')
  const [deleteDmConfirmMessageId, setDeleteDmConfirmMessageId] = useState<string | null>(null)
  useComposerFocusAfterClose(!!deleteDmConfirmMessageId)
  const [replyingToDm, setReplyingToDm] = useState<{ id: string; username: string; contentSnippet: string } | null>(null)
  const [dmDraftAttachments, setDmDraftAttachments] = useState<DraftAttachmentItem[]>([])
  const dmMessagesByChannelRef = useRef<Record<string, UiDmMessage[]>>({})
  const activeDmChannelIdRef = useRef(activeDmChannelId)
  const pendingDmMessageFingerprintsRef = useRef(new Set<string>())
  const dmMessagesRequestRef = useRef(0)
  const socialContextMenuTriggerRef = useRef<HTMLElement | null>(null)
  const socialSidebarRef = useRef<HTMLElement | null>(null)
  const socialContentRef = useRef<HTMLDivElement | null>(null)
  const { ref: socialMenuRef, style: socialMenuStyle } = useViewportMenu(socialContextMenu)

  useEffect(() => {
    setDmInput(readMessageDraft(userId, 'dm', activeDmChannelId))
    setDmDraftAttachments([])
  }, [activeDmChannelId, userId])

  const handleDmInputChange = useCallback((value: string) => {
    setDmInput(value)
    saveMessageDraft(userId, 'dm', activeDmChannelId, value)
  }, [activeDmChannelId, userId])
  useEffect(() => { activeDmChannelIdRef.current = activeDmChannelId }, [activeDmChannelId])
  useEffect(() => {
    const anchor = pendingDmNotificationAnchorRef.current
    if (!anchor || !activeDmChannelId || anchor.channelId === activeDmChannelId) return
    pendingDmNotificationAnchorRef.current = null
    setPendingDmNotificationAnchor(null)
  }, [activeDmChannelId])

  const closeSocialContextMenu = useCallback((restoreFocus = false) => {
    // Before the menu goes away, so a dialog opened from it knows where to return the focus.
    if (restoreFocus) socialContextMenuTriggerRef.current?.focus()
    setSocialContextMenu(null)
  }, [])

  const openSocialContextMenu = useCallback((
    event: ReactMouseEvent<HTMLElement>,
    target: Omit<SocialContextMenu, 'x' | 'y'>,
  ) => {
    event.preventDefault()
    const menuWidth = target.kind !== 'friend' ? 224 : 240
    const pad = 8
    const trigger = event.currentTarget.closest<HTMLElement>('.social-dm-item, .home-member-row') ?? event.currentTarget
    const rect = trigger.getBoundingClientRect()
    const sidebarRect = socialSidebarRef.current?.getBoundingClientRect()
    const socialContentRect = socialContentRef.current?.getBoundingClientRect()
    const menuContainerRect = target.kind !== 'friend' ? sidebarRect : socialContentRect
    const shouldCenterInSidebar = target.kind !== 'friend' && !!sidebarRect
    const shouldOpenFriendMenuLeft = target.kind === 'friend' && event.type === 'click'
    const preferredX = shouldCenterInSidebar && sidebarRect
      ? sidebarRect.left + (sidebarRect.width - menuWidth) / 2
      : shouldOpenFriendMenuLeft
        ? rect.right - menuWidth
        : rect.left
    const minX = menuContainerRect ? Math.max(pad, menuContainerRect.left + pad) : pad
    const maxX = menuContainerRect
      ? Math.min(window.innerWidth - menuWidth - pad, menuContainerRect.right - menuWidth - pad)
      : window.innerWidth - menuWidth - pad
    socialContextMenuTriggerRef.current = event.target instanceof HTMLElement ? event.target : event.currentTarget
    setSocialContextMenu({
      ...target,
      x: Math.min(Math.max(preferredX, minX), Math.max(minX, maxX)),
      y: rect.bottom + 4,
      trigger,
      horizontalBoundary: target.kind !== 'friend' ? socialSidebarRef.current : socialContentRef.current,
    })
  }, [])

  useEffect(() => {
    if (!socialContextMenu) return
    const closeMenu = (event: Event) => {
      if (event.target instanceof Node && socialMenuRef.current?.contains(event.target)) return
      closeSocialContextMenu()
    }
    const closeMenuOnKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeSocialContextMenu(true)
    }
    window.addEventListener('click', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    window.addEventListener('keydown', closeMenuOnKey)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('scroll', closeMenu, true)
      window.removeEventListener('keydown', closeMenuOnKey)
    }
  }, [closeSocialContextMenu, socialContextMenu, socialMenuRef])

  const rememberDmMessages = useCallback((channelId: string, messages: UiDmMessage[]) => {
    dmMessagesByChannelRef.current[channelId] = messages
    if (userId) setCachedDmMessages(userId, channelId, messages)
  }, [userId])

  const cachedDmMessages = useCallback((channelId: string) => {
    const local = dmMessagesByChannelRef.current[channelId]
    if (local) return local
    if (!userId) return undefined
    const shared = getCachedDmMessages(userId, channelId)
    if (shared) dmMessagesByChannelRef.current[channelId] = shared
    return shared
  }, [userId])

  const prefetchDmConversation = useCallback((channelId: string) => {
    if (!user || !userId || cachedDmMessages(channelId)) return
    void loadDmMessagesOnce(userId, channelId, () => dmApi.listMessages(channelId, token))
      .then((messages) => {
        rememberDmMessages(channelId, messages)
      })
      .catch(() => {
        // Click/open path owns user-facing error handling.
      })
  }, [cachedDmMessages, rememberDmMessages, token, user, userId])

  // Use user so web works: on web token is null, auth is via httpOnly cookie.
  const refreshServersAndFriends = useCallback(async () => {
    if (!userId) return
    const shouldBlockSocialUi = !useAppStore.getState().socialDataReady
    if (shouldBlockSocialUi) setSocialBootstrapLoading(true)

    setServersLoading(true)
    void serverApi.list(token)
      .then(setServers)
      .catch(console.error)
      .finally(() => {
        setServersLoading(false)
      })

    try {
      const [friendList, req, dms] = await Promise.all([
        friendApi.list(token),
        friendApi.requests(token),
        dmApi.listChannels(token),
      ])
      setStoreFriends(friendList)
      setIncomingRequests(req.incoming)
      setIncomingRequestCount(req.incoming.length)
      setOutgoingRequests(req.outgoing)
      setStoreDmChannels(dms)
      const pendingChannelId = pendingDmNotificationAnchorRef.current?.channelId
      setDmUnreadFromChannels(
        dms,
        pendingChannelId ? new Set([pendingChannelId]) : undefined,
      )
      setDmChannelIds(dms.map((d) => d.id))
      setSocialDataReady(true)
    } finally {
      setSocialBootstrapLoading(false)
    }
  }, [setDmChannelIds, setDmUnreadFromChannels, setIncomingRequestCount, setServers, setServersLoading, setSocialDataReady, setStoreFriends, setStoreDmChannels, token, userId])

  const refreshFriendRequests = useCallback(async () => {
    if (!userId) return
    const req = await friendApi.requests(token)
    setIncomingRequests(req.incoming)
    setIncomingRequestCount(req.incoming.length)
    setOutgoingRequests(req.outgoing)
  }, [setIncomingRequestCount, token, userId])

  useEffect(() => {
    if (!userId || !isMessagesView) return
    if (!useAppStore.getState().socialDataReady) setSocialBootstrapLoading(true)
    refreshServersAndFriends().catch(console.error)
  }, [isMessagesView, refreshServersAndFriends, userId])

  const openOfficialCommunity = useCallback(async () => {
    if (voxperyServer) {
      setActiveServer(voxperyServer.id)
      navigate(ROUTES.servers)
      return
    }
    try {
      const joined = await serverApi.join('voxpery', token)
      const list = await serverApi.list(token)
      setServers(list)
      setActiveServer(joined.id)
      navigate(ROUTES.servers)
    } catch (err) {
      pushToast({
        level: 'error',
        title: t('Join failed'),
        message: err instanceof Error ? err.message : t('Could not join server.'),
      })
    }
  }, [navigate, pushToast, setActiveServer, setServers, token, voxperyServer])

  const onlineFriends = useMemo(() => getVisibleFriendsForFilter(friends, 'online'), [friends])
  const visibleFriends = useMemo(
    () => (friendsFilter === 'requests' || friendsFilter === 'add' ? [] : getVisibleFriendsForFilter(friends, friendsFilter, friendsSearch)),
    [friends, friendsFilter, friendsSearch],
  )
  const requestQuery = friendsSearch.trim().toLowerCase()
  const visibleIncomingRequests = useMemo(() => incomingRequests.filter(request =>
    request.requester_username.toLowerCase().includes(requestQuery)), [incomingRequests, requestQuery])
  const visibleOutgoingRequests = useMemo(() => outgoingRequests.filter(request =>
    request.receiver_username.toLowerCase().includes(requestQuery)), [outgoingRequests, requestQuery])

  useEffect(() => {
    if (friendsFilter !== 'add' || !focusAddFriendRef.current) return
    focusAddFriendRef.current = false
    addFriendInputRef.current?.focus()
  }, [friendsFilter])

  const openAddFriend = () => {
    setFriendsSearch('')
    if (friendsFilter === 'add') addFriendInputRef.current?.focus()
    else {
      focusAddFriendRef.current = true
      setFriendsFilter('add')
    }
  }
  const refreshActiveDmConversation = useCallback(async (channelId: string) => {
    if (!user || !userId) return
    const requestId = ++dmMessagesRequestRef.current
    dmOlderRequestRef.current = null
    setDmLoadingOlder(false)
    setDmHasMoreOlder(false)
    const cached = cachedDmMessages(channelId)
    const waitsForNotificationAnchor = pendingDmNotificationAnchorRef.current?.channelId === channelId
    setDmConversationRefreshedChannelId((current) => current === channelId ? null : current)
    setDmConversationReady(!!cached && !waitsForNotificationAnchor)
    setDmMessages(cached ?? [])
    try {
      const ui = await loadDmMessagesOnce(userId, channelId, () => dmApi.listMessages(channelId, token))
      const merged = mergeLatestPageWithHistory(ui, withAuthorsFrom(cached ?? [], ui))
      rememberDmMessages(channelId, merged)
      if (requestId === dmMessagesRequestRef.current && activeDmChannelIdRef.current === channelId) {
        setDmMessages(merged)
        setDmHasMoreOlder(ui.length === 50)
        setDmConversationReady(true)
        setDmConversationRefreshedChannelId(channelId)
      }
    } catch (err) {
      if (requestId === dmMessagesRequestRef.current && activeDmChannelIdRef.current === channelId) {
        setDmConversationReady(true)
        setDmConversationRefreshedChannelId(channelId)
      }
      if (isDmAccessForbidden(err)) {
        if (activeDmChannelIdRef.current === channelId) {
          setActiveDmChannelId(null)
          setView('friends')
          setPersistedSocialView('friends')
        }
      } else {
        console.error(err)
      }
    }
  }, [cachedDmMessages, rememberDmMessages, token, user, userId, setActiveDmChannelId, setView])

  const loadOlderDmMessages = useCallback(async () => {
    const channelId = activeDmChannelId
    const before = dmMessages.find((message) => !message.clientStatus)?.id
    if (!channelId || !before || !dmHasMoreOlder || dmOlderRequestRef.current) return
    const request = {}
    const generation = dmMessagesRequestRef.current
    dmOlderRequestRef.current = request
    setDmLoadingOlder(true)
    try {
      const rows = await dmApi.listMessages(channelId, token, before)
      if (generation !== dmMessagesRequestRef.current || activeDmChannelIdRef.current !== channelId) return
      setDmMessages((current) => {
        const ids = new Set(current.map((message) => message.id))
        const next = [...rows.filter((message) => !ids.has(message.id)), ...current]
        rememberDmMessages(channelId, next)
        return next
      })
      setDmHasMoreOlder(rows.length === 50)
    } catch (error) {
      if (generation === dmMessagesRequestRef.current && activeDmChannelIdRef.current === channelId) {
        pushToast({ level: 'error', title: t('History could not load'), message: error instanceof Error ? error.message : t('Try loading older messages again.') })
      }
    } finally {
      if (dmOlderRequestRef.current === request) {
        dmOlderRequestRef.current = null
        setDmLoadingOlder(false)
      }
    }
  }, [activeDmChannelId, dmMessages, dmHasMoreOlder, token, rememberDmMessages, pushToast])

  useEffect(() => {
    if (!user || !activeDmChannelId || !isDmConversationVisible || !dmConversationReady
      || dmConversationRefreshedChannelId !== activeDmChannelId) return
    const channelId = activeDmChannelId
    const syncRead = () => {
      if (isAppBackgrounded() || pendingDmNotificationAnchorRef.current?.channelId === channelId) return
      // Messages that arrived while the app was in the background get the divider on return.
      const pendingUnread = useAppStore.getState().dmUnread[channelId] ?? 0
      if (pendingUnread > 0) setDmUnreadDividerCount(pendingUnread)
      clearDmUnread(channelId)
      void dmApi.markRead(channelId, token).catch(() => {})
    }
    syncRead()
    window.addEventListener('focus', syncRead)
    document.addEventListener('visibilitychange', syncRead)
    return () => {
      window.removeEventListener('focus', syncRead)
      document.removeEventListener('visibilitychange', syncRead)
    }
  }, [activeDmChannelId, activeDmUnread, clearDmUnread, dmConversationReady, dmConversationRefreshedChannelId, isDmConversationVisible, latestDmMessageId, token, user])

  useEffect(() => {
    if (!user || !activeDmChannelId) {
      setDmUnreadDividerCount(0)
      return
    }
    if (!isDmConversationVisible) {
      setDmUnreadDividerCount(0)
      return
    }

    const unreadCount = useAppStore.getState().dmUnread[activeDmChannelId] ?? 0
    setDmUnreadDividerCount(unreadCount > 0 ? unreadCount : 0)
    const notificationAnchor = pendingDmNotificationAnchorRef.current
    if (notificationAnchor?.channelId !== activeDmChannelId) {
      clearDmUnread(activeDmChannelId)
    }
    void refreshActiveDmConversation(activeDmChannelId)
  }, [activeDmChannelId, clearDmUnread, isDmConversationVisible, refreshActiveDmConversation, user])

  useEffect(() => {
    if (!user || !activeDmChannelId) return
    const channelId = activeDmChannelId
    let cancelled = false
    dmApi
      .listPins(channelId, token)
      .then((pins) => {
        if (!cancelled && activeDmChannelIdRef.current === channelId) setDmPins(pins)
      })
      .catch((err) => {
        if (isDmAccessForbidden(err)) {
          if (!cancelled && activeDmChannelIdRef.current === channelId) {
            setActiveDmChannelId(null)
            setView('friends')
            setPersistedSocialView('friends')
          }
        }
        if (!cancelled && activeDmChannelIdRef.current === channelId) setDmPins([])
      })
    return () => {
      cancelled = true
    }
  }, [activeDmChannelId, token, user, setActiveDmChannelId, setView])

  const refreshDmPins = useCallback(() => {
    if (!activeDmChannelId) return
    const channelId = activeDmChannelId
    dmApi.listPins(channelId, token)
      .then((pins) => {
        if (activeDmChannelIdRef.current === channelId) setDmPins(pins)
      })
      .catch(() => {
        if (activeDmChannelIdRef.current === channelId) setDmPins([])
      })
  }, [activeDmChannelId, token])

  useEffect(() => {
    if (!user) return
    const unsubscribe = onReconnect(() => {
      if (isMessagesView) void refreshFriendRequests().catch(() => {})

      const currentDmChannelId = activeDmChannelIdRef.current
      if (currentDmChannelId) {
        void refreshActiveDmConversation(currentDmChannelId)
        dmApi.listPins(currentDmChannelId, token)
          .then((pins) => {
            if (activeDmChannelIdRef.current === currentDmChannelId) setDmPins(pins)
          })
          .catch(() => {
            if (activeDmChannelIdRef.current === currentDmChannelId) setDmPins([])
          })
      }
    })
    return () => unsubscribe()
  }, [isMessagesView, onReconnect, refreshActiveDmConversation, refreshFriendRequests, token, user])

  const handlePinDmMessage = useCallback(async (messageId: string) => {
    if (!user || !activeDmChannelId) return
    try {
      await dmApi.pinMessage(activeDmChannelId, messageId, token)
      refreshDmPins()
    } catch (e) {
      pushToast({ level: 'error', title: t('Pin failed'), message: e instanceof Error ? e.message : t('Failed to pin') })
    }
  }, [activeDmChannelId, token, user, refreshDmPins, pushToast])

  const handleUnpinDmMessage = useCallback(async (messageId: string) => {
    if (!user || !activeDmChannelId) return
    try {
      await dmApi.unpinMessage(activeDmChannelId, messageId, token)
      refreshDmPins()
    } catch (e) {
      pushToast({ level: 'error', title: t('Unpin failed'), message: e instanceof Error ? e.message : t('Failed to unpin') })
    }
  }, [activeDmChannelId, token, user, refreshDmPins, pushToast])

  const handleToggleDmReaction = useCallback(async (messageId: string, emoji: string, reacted: boolean) => {
    if (!user) return
    try {
      const updated = reacted
        ? await dmApi.removeReaction(messageId, emoji, token)
        : await dmApi.addReaction(messageId, emoji, token)
      setDmMessages((prev) => {
        const next = prev.map((m) => (m.id === updated.id ? updated : m))
        if (activeDmChannelId) {
          rememberDmMessages(activeDmChannelId, next)
        }
        return next
      })
    } catch (e) {
      pushToast({
        level: 'error',
        title: t('Reaction failed'),
        message: e instanceof Error ? e.message : t('Could not update reaction.'),
      })
    }
  }, [token, user, pushToast, activeDmChannelId, rememberDmMessages])

  /* When switching to DM: lock window scroll and blur so nothing triggers page shift */
  useEffect(() => {
    if (view !== 'dm') return
    window.scrollTo(0, 0)
      ; (document.activeElement as HTMLElement | null)?.blur()
  }, [view])

  useEffect(() => {
    const unsub = subscribe((evt: unknown) => {
      const e = evt as { type?: string; data?: { channel_id?: string; message?: unknown; client_request_id?: string | null } }
      if (e?.type !== 'NewMessage') return
      const payload = e.data
      if (!payload) return
      const channelId = payload.channel_id as string
      if (channelId !== activeDmChannelIdRef.current) return
      const incoming = payload.message as MessageWithAuthor
      setDmMessages((prev) => {
        const next = applyIncomingMessage(prev, incoming, payload.client_request_id, user?.id)
        rememberDmMessages(channelId, next)
        return next
      })
    })
    return () => unsub()
  }, [rememberDmMessages, subscribe, user?.id])

  // Edits and deletions by any member (or this user's other sessions) apply to the cached
  // conversation and, when it is open, to its messages, pins and search results.
  useEffect(() => {
    const unsub = subscribe((event) => {
      if (event?.type !== 'MessageUpdated' && event?.type !== 'MessageDeleted') return
      const updated = event.type === 'MessageUpdated' ? event.data?.message : undefined
      const viewerId = event.type === 'MessageUpdated' ? event.data?.viewer_id : undefined
      const removedId = event.type === 'MessageDeleted' ? event.data?.message_id : undefined
      const channelId = event.data?.channel_id
      if (!channelId || !(updated?.id || removedId)) return
      const apply = <T extends MessageWithAuthor>(messages: T[]): T[] => (updated
        ? messages.map((m) => (m.id === updated.id ? applyMessageUpdate(m, updated, viewerId, user?.id) : m))
        : messages.filter((m) => m.id !== removedId))
      if (channelId !== activeDmChannelIdRef.current) {
        const cached = cachedDmMessages(channelId)
        if (cached) rememberDmMessages(channelId, apply(cached))
        return
      }
      setDmMessages((prev) => {
        const next = apply(prev)
        rememberDmMessages(channelId, next)
        return next
      })
      setDmPins(apply)
      setDmSearchResults((prev) => (prev ? apply(prev) : prev))
    })
    return () => unsub()
  }, [cachedDmMessages, rememberDmMessages, setDmSearchResults, subscribe, user?.id])

  useEffect(() => {
    const unsub = subscribe((event) => {
      if (event?.type !== 'MessagePinUpdated' || event.data.channel_id !== activeDmChannelIdRef.current) return
      const { channel_id: channelId, message_id: messageId, pinned } = event.data
      const message = cachedDmMessages(channelId)?.find((m) => m.id === messageId)
      if (pinned && !message) refreshDmPins()
      else setDmPins((prev) => withPinUpdate(prev, event.data, message))
    })
    return () => unsub()
  }, [cachedDmMessages, refreshDmPins, subscribe])

  // A participant's new name or avatar applies to their messages in every conversation.
  useEffect(() => {
    const unsub = subscribe((evt: unknown) => {
      const e = evt as { type?: string; data?: { user?: AuthorProfileUpdate } }
      const profile = e?.type === 'UserUpdated' ? e.data?.user : undefined
      if (!profile?.id) return
      rememberProfileUpdate(profile)
      setDmMessages((prev) => withUpdatedAuthor(prev, profile))
      Object.entries(dmMessagesByChannelRef.current).forEach(([cachedChannelId, cached]) => {
        dmMessagesByChannelRef.current[cachedChannelId] = withUpdatedAuthor(cached, profile)
      })
      if (userId) updateCachedDmMessages(userId, (messages) => withUpdatedAuthor(messages, profile))
      setDmPins((prev) => withUpdatedAuthor(prev, profile))
    })
    return () => unsub()
  }, [subscribe, userId])

  // Keep friends list and DM channel peer status in sync with PresenceUpdate (online/offline)
  useEffect(() => {
    const unsub = subscribe((evt: unknown) => {
      const e = evt as { type?: string; data?: { user_id?: string; status?: string; status_message?: StatusMessage | null } }
      if (e?.type !== 'PresenceUpdate') return
      const { user_id, status, status_message } = e.data ?? {}
      if (!user_id || status == null) return
      applyProfileFields(user_id, { status, status_message: status_message ?? null })
    })
    return () => unsub()
  }, [subscribe])

  // Instant social refresh when friend requests/friendships change on either side.
  useEffect(() => {
    if (!userId || !isMessagesView) return
    const unsub = subscribe((evt: unknown) => {
      const e = evt as { type?: string; data?: { user_id?: string } }
      if (e?.type !== 'FriendUpdate') return
      const uid = e.data?.user_id
      if (uid !== userId) return
      refreshFriendRequests().catch(() => { })
    })
    return () => unsub()
  }, [isMessagesView, refreshFriendRequests, subscribe, userId])

  const openMessageForFriend = openDirectMessage

  const sendFriendRequest = async () => {
    if (!user || !addFriendUsername.trim() || sendingFriendRequestRef.current) return
    sendingFriendRequestRef.current = true
    setSendingFriendRequest(true)
    setAddFriendMessage(null)
    try {
      await friendApi.sendRequest(addFriendUsername.trim(), token)
      setAddFriendMessage({ text: t('Friend request sent.'), tone: 'success' })
      setAddFriendUsername('')
      const req = await friendApi.requests(token)
      setIncomingRequests(req.incoming)
      setIncomingRequestCount(req.incoming.length)
      setOutgoingRequests(req.outgoing)
    } catch (err: unknown) {
      setAddFriendMessage({ text: (err as Error)?.message ?? t('Failed to send request'), tone: 'error' })
    } finally {
      sendingFriendRequestRef.current = false
      setSendingFriendRequest(false)
    }
  }

  /** Runs one accept, reject or cancel at a time per request; a failure keeps the row and says why. */
  const runRequestAction = async (requestId: string, failureTitle: string, action: () => Promise<unknown>, refresh: () => Promise<unknown>) => {
    if (!user || pendingRequestIdsRef.current.has(requestId)) return
    const setPending = (pending: boolean) => {
      const next = new Set(pendingRequestIdsRef.current)
      if (pending) next.add(requestId)
      else next.delete(requestId)
      pendingRequestIdsRef.current = next
      setPendingRequestIds(next)
    }
    setPending(true)
    try {
      await action()
      // The request is answered even when the lists cannot be refreshed right now.
      await refresh().catch((err: unknown) => console.warn('[Voxpery] Friend requests could not be refreshed.', err))
    } catch (err) {
      pushToast({
        level: 'error',
        title: failureTitle,
        message: err instanceof Error ? err.message : t('Could not update this friend request.'),
      })
    } finally {
      setPending(false)
    }
  }

  const acceptRequest = (requestId: string) => runRequestAction(
    requestId,
    t('Could not accept request'),
    () => friendApi.acceptRequest(requestId, token),
    async () => {
      const [friendList] = await Promise.all([friendApi.list(token), refreshFriendRequests()])
      setStoreFriends(friendList)
    },
  )

  const rejectRequest = (requestId: string) => runRequestAction(
    requestId,
    t('Could not reject request'),
    () => friendApi.rejectRequest(requestId, token),
    refreshFriendRequests,
  )

  const cancelOutgoingRequest = (requestId: string) => runRequestAction(
    requestId,
    t('Could not cancel request'),
    () => friendApi.rejectRequest(requestId, token),
    refreshFriendRequests,
  )

  const confirmRemoveFriend = async () => {
    if (!user || !removeFriendTarget || removingFriend) return
    setRemovingFriend(true)
    try {
      await friendApi.remove(removeFriendTarget.id, token)
      const removedId = removeFriendTarget.id
      setStoreFriends(useAppStore.getState().friends.filter((f) => f.id !== removedId))
      setRemoveFriendTarget(null)
    } catch (err) {
      pushToast({
        level: 'error',
        title: t('Remove failed'),
        message: err instanceof Error ? err.message : t('Could not remove friend.'),
      })
    } finally {
      setRemovingFriend(false)
    }
  }

  const handleToggleDmPinned = useCallback(async (channelId: string, pinned: boolean) => {
    if (!user || updatingDmPreferenceId) return
    const previousChannels = useAppStore.getState().dmChannels
    const nextChannels = sortDmChannels(
      previousChannels.map((channel) =>
        channel.id === channelId
          ? { ...channel, is_pinned: pinned, pinned_at: pinned ? new Date().toISOString() : null }
          : channel,
      ),
    )
    setUpdatingDmPreferenceId(channelId)
    setStoreDmChannels(nextChannels)
    try {
      await dmApi.updateChannelPreferences(channelId, pinned, token)
    } catch (err) {
      setStoreDmChannels(previousChannels)
      pushToast({
        level: 'error',
        title: pinned ? t('Pin failed') : t('Unpin failed'),
        message: err instanceof Error ? err.message : t('Could not update this conversation.'),
      })
    } finally {
      setUpdatingDmPreferenceId(null)
    }
  }, [pushToast, setStoreDmChannels, token, updatingDmPreferenceId, user])

  const handleHideDmChannel = useCallback(async (channelId: string) => {
    const previousChannels = useAppStore.getState().dmChannels
    const nextChannels = previousChannels.filter((channel) => channel.id !== channelId)
    setSocialContextMenu(null)
    setStoreDmChannels(nextChannels)
    setDmChannelIds(nextChannels.map((channel) => channel.id))
    if (activeDmChannelId === channelId) {
      setView('friends')
      setActiveDmChannelId(null)
      setPersistedSocialView('friends')
      navigate(ROUTES.home)
    }
    try {
      await dmApi.hideChannel(channelId, token)
    } catch (err) {
      setStoreDmChannels(previousChannels)
      setDmChannelIds(previousChannels.map((channel) => channel.id))
      pushToast({
        level: 'error',
        title: t('DM hide failed'),
        message: err instanceof Error ? err.message : t('Could not hide this conversation.'),
      })
    }
  }, [activeDmChannelId, navigate, pushToast, setActiveDmChannelId, setDmChannelIds, setStoreDmChannels, token])

  const handleDmAttachmentPick = async (files: FileList | null) => {
    if (!files) return
    const incoming = Array.from(files)
    const remainingSlots = Math.max(0, 4 - dmDraftAttachments.length)
    if (remainingSlots === 0) {
      pushToast({
        level: 'error',
        title: t('Upload blocked'),
        message: t('Maximum 4 attachments per message.'),
      })
      return
    }
    const list = incoming.slice(0, remainingSlots)
    if (incoming.length > remainingSlots) {
      pushToast({
        level: 'error',
        title: t('Upload blocked'),
        message: t('Maximum 4 attachments per message.'),
      })
    }
    const allowed: File[] = []
    const oversized: string[] = []
    for (const f of list) {
      if (f.size > MAX_CHAT_ATTACHMENT_BYTES) {
        oversized.push(f.name)
        continue
      }
      allowed.push(f)
    }
    if (oversized.length > 0) {
      const maxMb = getMaxChatAttachmentMb()
      pushToast({
        level: 'error',
        title: t('Upload blocked'),
        message: t('Maximum {{maxMb}} MB per file. Too large: {{join}}', { maxMb, join: oversized.join(', ') }),
      })
    }
    if (allowed.length === 0) return
    const pending = createUploadingDraftAttachments(allowed)
    const pendingIds = pending.map((attachment) => attachment.localId)
    setDmDraftAttachments((prev) => [...prev, ...pending].slice(0, 4))
    try {
      const uploaded = await attachmentApi.uploadFiles(allowed, token)
      setDmDraftAttachments((prev) => applyUploadedDraftAttachments(prev, pendingIds, uploaded))
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : t('Could not upload attachment(s).')
      setDmDraftAttachments((prev) => markDraftAttachmentsFailed(prev, pendingIds, t('Upload failed')))
      pushToast({
        level: 'error',
        title: t('Upload failed'),
        message: errorMessage,
      })
    }
  }

  const handleRetryDmAttachment = useCallback(async (localId: string) => {
    const target = dmDraftAttachments.find((attachment) => attachment.localId === localId)
    if (!target?.file) return
    setDmDraftAttachments((prev) => setDraftAttachmentUploading(prev, localId))
    try {
      const [uploaded] = await attachmentApi.uploadFiles([target.file], token)
      if (!uploaded) throw new Error('Could not upload attachment.')
      setDmDraftAttachments((prev) => applyUploadedDraftAttachments(prev, [localId], [uploaded]))
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : t('Could not upload attachment(s).')
      setDmDraftAttachments((prev) => markDraftAttachmentsFailed(prev, [localId], t('Upload failed')))
      pushToast({
        level: 'error',
        title: t('Upload failed'),
        message: errorMessage,
      })
    }
  }, [dmDraftAttachments, token, pushToast])

  const handleSendDm = async (_e?: FormEvent, forceContent?: string) => {
    if (!user || !activeDmChannelId) return
    const channelId = activeDmChannelId
    if (hasPendingDraftAttachments(dmDraftAttachments)) {
      pushToast({
        level: 'error',
        title: t('Attachment still pending'),
        message: t('Finish uploading attachments or retry failed ones before sending.'),
      })
      return
    }
    const isForcedContent = typeof forceContent === 'string'
    const inputValue = isForcedContent ? forceContent : dmInput
    const bodyText = inputValue.trim()
    const attachmentsToSend = getUploadedDraftAttachments(dmDraftAttachments)
    if (!bodyText && attachmentsToSend.length === 0) return
    const content = replyingToDm
      ? `> @${replyingToDm.username}: ${replyingToDm.contentSnippet}\n\n${bodyText}`
      : bodyText
    if (countMessageCharacters(content) > MESSAGE_MAX_CHARACTERS) {
      pushToast({ level: 'error', title: t('Message too long'), message: t('Messages can contain up to 4000 characters, including the reply quote.') })
      return
    }
    const sendFingerprint = `${channelId}\n${content}\n${JSON.stringify(attachmentsToSend)}`
    if (pendingDmMessageFingerprintsRef.current.has(sendFingerprint)) return
    pendingDmMessageFingerprintsRef.current.add(sendFingerprint)
    setReplyingToDm(null)
    if (!isForcedContent) setDmInput('')
    setDmDraftAttachments([])
    const clientId = createSecureId()
    const optimisticId = `local-${clientId}`
    const optimistic: UiDmMessage = {
      id: optimisticId,
      channel_id: channelId,
      content,
      attachments: attachmentsToSend,
      created_at: new Date().toISOString(),
      edited_at: null,
      author: {
        user_id: user?.id ?? 'local',
        username: user?.username ?? t('You'),
        avatar_url: user?.avatar_url,
      },
      clientId,
      clientStatus: 'sending',
    }
    setDmMessages((prev) => {
      const next = [...withoutFailedDuplicates(prev, content, attachmentsToSend), optimistic]
      rememberDmMessages(channelId, next)
      return next
    })
    try {
      // Sends of one conversation go out in the order they were written; see createSendQueue.
      const msg = await enqueueMessageSend(`dm:${channelId}`, () => dmApi.sendMessage(channelId, content, attachmentsToSend, token, clientId))
      clearDmUnread(channelId)
      setStoreDmChannels(
        touchDmChannelActivity(useAppStore.getState().dmChannels, channelId, msg.created_at),
      )
      const applySentDm = (current: UiDmMessage[]) => {
        return reconcileConfirmedMessage(current, clientId, msg)
      }
      if (activeDmChannelIdRef.current === channelId) {
        setDmMessages((prev) => {
          const next = applySentDm(prev)
          rememberDmMessages(channelId, next)
          return next
        })
      } else {
        rememberDmMessages(channelId, applySentDm(dmMessagesByChannelRef.current[channelId] ?? []))
      }
      if (!isForcedContent) {
        clearMessageDraftIfUnchanged(userId, 'dm', channelId, inputValue)
      }
    } catch (err) {
      const applyFailedDm = (current: UiDmMessage[]) =>
        current.map((m) =>
          m.clientId === clientId
            ? { ...m, clientStatus: 'failed' as const, clientError: err instanceof Error ? err.message : t('Send failed'), clientDraft: isForcedContent ? undefined : inputValue }
            : m
        )
      if (activeDmChannelIdRef.current === channelId) {
        setDmMessages((prev) => {
          const next = applyFailedDm(prev)
          rememberDmMessages(channelId, next)
          return next
        })
      } else {
        rememberDmMessages(channelId, applyFailedDm(dmMessagesByChannelRef.current[channelId] ?? []))
      }
      if (!isForcedContent && activeDmChannelIdRef.current === channelId) {
        setDmInput((current) => current || inputValue)
      }
    } finally {
      pendingDmMessageFingerprintsRef.current.delete(sendFingerprint)
    }
  }

  const handleRetryDmMessage = useCallback(
    async (clientId: string) => {
      if (!user || !activeDmChannelId) return
      const channelId = activeDmChannelId
      const target = dmMessages.find((m) => m.clientId === clientId)
      if (!target || target.clientStatus !== 'failed') return
      setDmMessages((prev) => {
        const next = prev.map((m) =>
          m.clientId === clientId ? { ...m, clientStatus: 'sending' as const, clientError: undefined } : m
        )
        rememberDmMessages(channelId, next)
        return next
      })
      try {
        const msg = await enqueueMessageSend(`dm:${channelId}`, () => dmApi.sendMessage(
          channelId,
          target.content,
          target.attachments ?? [],
          token,
          clientId,
        ))
        clearDmUnread(channelId)
        const applyRetriedDm = (current: UiDmMessage[]) => reconcileConfirmedMessage(current, clientId, msg)
        if (activeDmChannelIdRef.current === channelId) {
          setDmMessages((prev) => {
            const next = applyRetriedDm(prev)
            rememberDmMessages(channelId, next)
            return next
          })
        } else {
          rememberDmMessages(channelId, applyRetriedDm(dmMessagesByChannelRef.current[channelId] ?? []))
        }
        if (target.clientDraft && activeDmChannelIdRef.current === channelId) {
          setDmInput((current) => (current === target.clientDraft ? '' : current))
          clearMessageDraftIfUnchanged(userId, 'dm', channelId, target.clientDraft)
        }
      } catch (err) {
        const applyFailedRetry = (current: UiDmMessage[]) =>
          current.map((m) =>
            m.clientId === clientId
              ? { ...m, clientStatus: 'failed' as const, clientError: err instanceof Error ? err.message : t('Retry failed') }
              : m
          )
        if (activeDmChannelIdRef.current === channelId) {
          setDmMessages((prev) => {
            const next = applyFailedRetry(prev)
            rememberDmMessages(channelId, next)
            return next
          })
        } else {
          rememberDmMessages(channelId, applyFailedRetry(dmMessagesByChannelRef.current[channelId] ?? []))
        }
      }
    },
    [token, activeDmChannelId, dmMessages, user, userId, clearDmUnread, rememberDmMessages]
  )

  // Search results open in their own panel; the conversation stays visible.
  const displayedDmMessages = useMemo(() => (
    dmMessages.filter((message) => message.channel_id === activeDmChannelId)
  ), [activeDmChannelId, dmMessages])

  const [dmSearchJump, setDmSearchJump] = useState<{ channelId: string; messageId: string } | null>(null)
  const [dmSearchJumpLoadingId, setDmSearchJumpLoadingId] = useState<string | null>(null)
  const goToDmSearchResult = useCallback(async (messageId: string) => {
    const channelId = activeDmChannelId
    if (!channelId || dmSearchJumpLoadingId) return
    if (dmMessages.some((message) => message.id === messageId)) {
      setDmSearchJump({ channelId, messageId })
      return
    }
    // Direct messages have no "around" endpoint: page back through history (bounded) until found.
    const generation = dmMessagesRequestRef.current
    setDmSearchJumpLoadingId(messageId)
    try {
      let loaded = dmMessages.filter((message) => message.channel_id === channelId)
      let hasMore = dmHasMoreOlder
      for (let page = 0; page < DM_SEARCH_JUMP_MAX_PAGES && hasMore; page += 1) {
        const before = loaded.find((message) => !message.clientStatus)?.id
        if (!before) break
        const rows = await dmApi.listMessages(channelId, token, before)
        if (generation !== dmMessagesRequestRef.current || activeDmChannelIdRef.current !== channelId) return
        const ids = new Set(loaded.map((message) => message.id))
        loaded = [...rows.filter((message) => !ids.has(message.id)), ...loaded]
        hasMore = rows.length === 50
        if (rows.some((message) => message.id === messageId)) break
      }
      setDmMessages((current) => {
        const ids = new Set(current.map((message) => message.id))
        const next = [...loaded.filter((message) => !ids.has(message.id)), ...current]
        rememberDmMessages(channelId, next)
        return next
      })
      setDmHasMoreOlder(hasMore)
      if (loaded.some((message) => message.id === messageId)) {
        setDmSearchJump({ channelId, messageId })
      } else {
        pushToast({ level: 'error', title: t('Message is further back'), message: t('Scroll up to load older messages and find it.') })
      }
    } catch {
      if (generation === dmMessagesRequestRef.current && activeDmChannelIdRef.current === channelId) {
        pushToast({ level: 'error', title: t('Message unavailable'), message: t('Could not load this message. Try again.') })
      }
    } finally {
      setDmSearchJumpLoadingId(null)
    }
  }, [activeDmChannelId, dmHasMoreOlder, dmMessages, dmSearchJumpLoadingId, pushToast, rememberDmMessages, token])

  const notificationJumpMessageId = useMemo(() => {
    const anchor = pendingDmNotificationAnchor ?? routeDmNotificationAnchor
    if (!anchor || anchor.channelId !== activeDmChannelId) return null
    if (dmConversationRefreshedChannelId !== anchor.channelId || dmSearch.trim()) return null
    if (anchor.messageId && dmMessages.some((message) => message.id === anchor.messageId)) {
      return anchor.messageId
    }
    return dmMessages.at(-1)?.id ?? null
  }, [activeDmChannelId, dmConversationRefreshedChannelId, dmMessages, dmSearch, pendingDmNotificationAnchor, routeDmNotificationAnchor])

  const isNotificationHistoryPending =
    pendingDmNotificationAnchor?.channelId === activeDmChannelId
    && dmConversationRefreshedChannelId !== activeDmChannelId

  const handleDmNotificationAnchorVisible = useCallback(() => {
    const anchor = pendingDmNotificationAnchorRef.current
    if (!anchor || anchor.channelId !== activeDmChannelIdRef.current) return
    pendingDmNotificationAnchorRef.current = null
    setPendingDmNotificationAnchor(null)
    clearDmUnread(anchor.channelId)
    void dmApi.markRead(anchor.channelId, token).catch(() => {
      // Best-effort read sync; the next conversation refresh will reconcile.
    })
  }, [clearDmUnread, token])

  const saveDmEdit = useCallback(async () => {
    if (!user || !editingDmMessageId || !editingDmContent.trim()) return
    if (countMessageCharacters(editingDmContent.trim()) > MESSAGE_MAX_CHARACTERS) {
      pushToast({ level: 'error', title: t('Edit too long'), message: t('Messages can contain up to 4000 characters.') })
      return
    }
    try {
      const updated = await dmApi.editMessage(editingDmMessageId, editingDmContent.trim(), token)
      setDmMessages((prev) => {
        const next = prev.map((m) => (m.id === updated.id ? updated : m))
        if (activeDmChannelId) rememberDmMessages(activeDmChannelId, next)
        return next
      })
      if (dmSearch.trim()) {
        setDmSearchResults((prev) => (prev ? prev.map((m) => (m.id === updated.id ? updated : m)) : null))
      }
      setEditingDmMessageId(null)
      setEditingDmContent('')
    } catch (err) {
      pushToast({ level: 'error', title: t('Edit failed'), message: err instanceof Error ? err.message : t('Could not edit message.') })
    }
  }, [user, token, editingDmMessageId, editingDmContent, activeDmChannelId, dmSearch, rememberDmMessages, setDmSearchResults, pushToast])

  const removeDmMessage = useCallback(
    async (messageId: string) => {
      if (!user) return
      const isLocalOptimistic = messageId.startsWith('local-')
      if (isLocalOptimistic) {
        setDmMessages((prev) => {
          const next = prev.filter((m) => m.id !== messageId)
          if (activeDmChannelId) rememberDmMessages(activeDmChannelId, next)
          return next
        })
        setDeleteDmConfirmMessageId(null)
        return
      }
      try {
        await dmApi.deleteMessage(messageId, token)
        setDmMessages((prev) => {
          const next = prev.filter((m) => m.id !== messageId)
          if (activeDmChannelId) rememberDmMessages(activeDmChannelId, next)
          return next
        })
        if (dmSearch.trim()) {
          setDmSearchResults((prev) => (prev ? prev.filter((m) => m.id !== messageId) : null))
        }
        setDeleteDmConfirmMessageId(null)
      } catch {
        setDeleteDmConfirmMessageId(null)
      }
    },
    [user, token, activeDmChannelId, dmSearch, rememberDmMessages, setDmSearchResults]
  )



  return (
    <div className={`home-page ${isMobileSocialSidebarOpen ? 'home-page--mobile-sidebar-open' : ''}`}>
      <aside ref={socialSidebarRef} className={`social-sidebar ${isMobileSocialSidebarOpen ? 'social-sidebar--mobile-open' : ''}`}>
        <div className="social-sidebar-header"><MessageCircle size={17} aria-hidden="true" /><span>{t('Social')}</span></div>
        <button
          type="button"
          className={`social-nav-item ${view === 'friends' ? 'active' : ''}`}
          aria-current={view === 'friends' ? 'page' : undefined}
          onClick={() => {
            setView('friends')
            setPersistedSocialView('friends')
            if (location.pathname !== ROUTES.home) navigate(ROUTES.home)
            setMobileSidebarPanel('none')
          }}
        >
          <span className="social-nav-icon"><Users size={16} aria-hidden="true" /></span>
          <span className="social-nav-item-label">{t('Friends')}</span>
          {incomingRequests.length > 0 && <span className="notif-dot" />}
        </button>
        <div className="social-sidebar-divider" />
        <div className="social-sidebar-title">
          <h2>{t('Direct Messages')}</h2>
          <button
            ref={newDmButtonRef}
            type="button"
            className="social-new-dm-btn"
            title={t('New direct message')}
            aria-label={t('New direct message')}
            onClick={() => setNewDmPickerOpen(true)}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
        {showSocialBootstrapLoading ? (
          <div className="home-sidebar-skeleton" aria-hidden="true">
            <div className="home-sidebar-skeleton-row" />
            <div className="home-sidebar-skeleton-row" />
            <div className="home-sidebar-skeleton-row short" />
          </div>
        ) : dmChannels.length === 0 ? (
          <div className="home-empty-row home-empty-row--sidebar">
            {t('No DMs yet')}
            <span>
              {friends.length > 0
                ? t('Pick a friend to start your first conversation.')
                : t('Add a friend to start your first conversation.')}
            </span>
          </div>
        ) : (
          dmChannels.map((channel, index) => (
            <Fragment key={channel.id}>
              {channel.is_pinned && (index === 0 || !dmChannels[index - 1]?.is_pinned) && (
                <h3 className="social-dm-group-label"><Pin size={12} aria-hidden="true" />{t('Pinned')}</h3>
              )}
              {!channel.is_pinned && (index === 0 || dmChannels[index - 1]?.is_pinned) && (
                <h3 className="social-dm-group-label"><Clock3 size={12} aria-hidden="true" />{t('Recent')}</h3>
              )}
            <div
              className={`social-dm-item ${view === 'dm' && activeDmChannelId === channel.id ? 'active' : ''}`}
              onPointerEnter={() => prefetchDmConversation(channel.id)}
              onContextMenu={(event) => {
                openSocialContextMenu(event, {
                  kind: channel.is_group ? 'group' : 'dm',
                  channelId: channel.id,
                  userId: channel.peer_id,
                  username: channel.peer_username,
                  avatarUrl: channel.peer_avatar_url,
                  status: channel.peer_status,
                })
              }}
            >
              <button
                type="button"
                className="social-dm-open"
                onFocus={() => prefetchDmConversation(channel.id)}
                onClick={(e) => {
                  e.currentTarget.blur()
                  const cached = cachedDmMessages(channel.id)
                  setDmMessages(cached ?? [])
                  setDmConversationReady(!!cached)
                  setView('dm')
                  setActiveDmChannelId(channel.id)
                  setPersistedSocialView('dm')
                  clearDmUnread(channel.id)
                  if (location.pathname !== ROUTES.dm) navigate(ROUTES.dm)
                  setMobileSidebarPanel('none')
                }}
                aria-label={channel.is_group ? t('Open group {{peer_username}}', { peer_username: channel.peer_username }) : t('Open DM with {{peer_username}}', { peer_username: channel.peer_username })}
                aria-current={view === 'dm' && activeDmChannelId === channel.id ? 'page' : undefined}
              >
                <div className={channel.is_group ? 'home-member-avatar social-dm-group-avatar' : `home-member-avatar avatar-status-${(channel.peer_status ?? 'offline') as StatusValue}`}>
                  {channel.is_group ? (
                    <Users size={16} aria-hidden="true" />
                  ) : channel.peer_avatar_url ? (
                    <AvatarImage url={channel.peer_avatar_url} playOnHoverOf=".social-dm-item" />
                  ) : (
                    channel.peer_username.charAt(0).toUpperCase()
                  )}
                </div>
                <div className="home-member-meta">
                  <div title={channel.peer_username}>{channel.peer_username}</div>
                  <span className="social-dm-status">{channel.is_group
                    ? t('{{count}} members', { count: channel.members?.length ?? 0 })
                    : <StatusMessageText
                        message={channel.peer_status_message}
                        fallback={channel.peer_status === 'online' ? t('Online') : channel.peer_status === 'dnd' ? t('Do Not Disturb') : t('Offline')}
                      />}</span>
                </div>
              </button>
              <div className="social-dm-actions">
                {(dmUnread[channel.id] ?? 0) > 0 && <span className="social-dm-unread">{formatBadgeCount(dmUnread[channel.id] ?? 0)}</span>}
                <button
                  type="button"
                  className="home-member-action social-dm-close"
                  title={t('Hide conversation')}
                  aria-label={channel.is_group ? t('Hide group {{peer_username}}', { peer_username: channel.peer_username }) : t('Hide DM with {{peer_username}}', { peer_username: channel.peer_username })}
                  onClick={() => void handleHideDmChannel(channel.id)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            </Fragment>
          ))
        )}

      </aside>
      {isMobileSocialSidebarOpen && (
        <button
          type="button"
          className="mobile-sidebar-backdrop"
          aria-label={t('Close social sidebar')}
          onClick={() => setMobileSidebarPanel('none')}
        />
      )}

      <section className={`home-main${view === 'dm' ? ' home-main-dm' : ''}`}>
        <HomeSocialContent
          acceptRequest={acceptRequest}
          activeDmChannelId={activeDmChannelId}
          addFriendInputRef={addFriendInputRef}
          addFriendMessage={addFriendMessage}
          addFriendUsername={addFriendUsername}
          cancelOutgoingRequest={cancelOutgoingRequest}
          displayedDmMessages={displayedDmMessages}
          dmConversationReady={dmConversationReady}
          dmDraftAttachments={dmDraftAttachments}
          dmHasMoreOlder={dmHasMoreOlder}
          dmInput={dmInput}
          dmLoadingOlder={dmLoadingOlder}
          dmPins={dmPins}
          dmSearch={dmSearch}
          dmSearchJump={dmSearchJump}
          dmSearchJumpLoadingId={dmSearchJumpLoadingId}
          dmSearchResults={dmSearchResults}
          dmSearchError={dmSearchError}
          retryDmSearch={retryDmSearch}
          dmUnreadDividerCount={dmUnreadDividerCount}
          editingDmContent={editingDmContent}
          editingDmMessageId={editingDmMessageId}
          friends={friends}
          friendsFilter={friendsFilter}
          friendsSearch={friendsSearch}
          friendsSearchRef={friendsSearchRef}
          goToDmSearchResult={goToDmSearchResult}
          handleDmAttachmentPick={handleDmAttachmentPick}
          handleDmInputChange={handleDmInputChange}
          handleDmNotificationAnchorVisible={handleDmNotificationAnchorVisible}
          handlePinDmMessage={handlePinDmMessage}
          handleRetryDmAttachment={handleRetryDmAttachment}
          handleRetryDmMessage={handleRetryDmMessage}
          handleSendDm={handleSendDm}
          handleToggleDmReaction={handleToggleDmReaction}
          handleUnpinDmMessage={handleUnpinDmMessage}
          incomingRequests={incomingRequests}
          isMessagesView={isMessagesView}
          isNotificationHistoryPending={isNotificationHistoryPending}
          loadOlderDmMessages={loadOlderDmMessages}
          navigate={navigate}
          notificationJumpMessageId={notificationJumpMessageId}
          onlineFriends={onlineFriends}
          openAddFriend={openAddFriend}
          openMessageForFriend={openMessageForFriend}
          openOfficialCommunity={openOfficialCommunity}
          openSocialContextMenu={openSocialContextMenu}
          openingDmPeerId={openingDmPeerId}
          pendingRequestIds={pendingRequestIds}
          rejectRequest={rejectRequest}
          replyingToDm={replyingToDm}
          requestQuery={requestQuery}
          saveDmEdit={saveDmEdit}
          sendFriendRequest={sendFriendRequest}
          sendingFriendRequest={sendingFriendRequest}
          setAddFriendUsername={setAddFriendUsername}
          setDeleteDmConfirmMessageId={setDeleteDmConfirmMessageId}
          setDmDraftAttachments={setDmDraftAttachments}
          setDmSearch={setDmSearch}
          setDmSearchJump={setDmSearchJump}
          setEditingDmContent={setEditingDmContent}
          setEditingDmMessageId={setEditingDmMessageId}
          setFriendsFilter={setFriendsFilter}
          setFriendsSearch={setFriendsSearch}
          setGroupDmDialog={setGroupDmDialog}
          setProfileCard={setProfileCard}
          setReplyingToDm={setReplyingToDm}
          setView={setView}
          showSocialBootstrapLoading={showSocialBootstrapLoading}
          socialContentRef={socialContentRef}
          storeDmChannels={storeDmChannels}
          user={user}
          view={view}
          visibleFriends={visibleFriends}
          visibleIncomingRequests={visibleIncomingRequests}
          visibleOutgoingRequests={visibleOutgoingRequests}
          voxperyServer={voxperyServer}
        />
      </section>

      <HomeContextMenu
        closeSocialContextMenu={closeSocialContextMenu}
        dmChannels={dmChannels}
        friends={friends}
        handleHideDmChannel={handleHideDmChannel}
        handleToggleDmPinned={handleToggleDmPinned}
        openDirectMessage={openDirectMessage}
        openingDmPeerId={openingDmPeerId}
        setGroupDmDialog={setGroupDmDialog}
        setProfileCard={setProfileCard}
        setRemoveFriendTarget={setRemoveFriendTarget}
        socialContextMenu={socialContextMenu}
        socialMenuRef={socialMenuRef}
        socialMenuStyle={socialMenuStyle}
        updatingDmPreferenceId={updatingDmPreferenceId}
      />

      {profileCard && createPortal(
        <MemberProfileDialog
          member={profileCard}
          isServerOwner={false}
          onClose={() => setProfileCard(null)}
          actions={{
            canSendDm: profileCard.user_id !== user?.id,
            canAddFriend: profileCard.user_id !== user?.id && !friends.some((friend) => friend.id === profileCard.user_id),
            onSendDm: () => {
              setProfileCard(null)
              void openDirectMessage(profileCard.user_id)
            },
            onAddFriend: () => {
              if (profileCard.user_id === user?.id) return
              void friendApi.sendRequest(profileCard.username, token)
                .then(() => friendApi.list(token))
                .then(setStoreFriends)
                .catch((error: unknown) => {
                  pushToast({
                    level: 'error',
                    title: t('Add friend failed'),
                    message: error instanceof Error ? error.message : t('Could not send friend request.'),
                  })
                })
            },
          }}
        />,
        document.body,
      )}

      {newDmPickerOpen && (
        <DmFriendPicker
          mode="new"
          friends={friends}
          busy={groupDmBusy || openingDmPeerId !== null}
          onSubmit={(selectedIds, groupName) => void handleNewDmSubmit(selectedIds, groupName)}
          onClose={() => setNewDmPickerOpen(false)}
          returnFocusRef={newDmButtonRef}
        />
      )}

      {groupDmDialog && user && (() => {
        const channel = dmChannels.find((candidate) => candidate.id === groupDmDialog.channelId && candidate.is_group)
        if (!channel) return null
        const members = channel.members ?? []
        if (groupDmDialog.kind === 'add') {
          return (
            <DmFriendPicker
              mode="add"
              friends={friends}
              excludeIds={members.map((member) => member.id)}
              capacity={Math.max(0, MAX_GROUP_DM_MEMBERS - members.length)}
              busy={groupDmBusy}
              onSubmit={(selectedIds) => void runGroupDmAction(t('Add members failed'), async () => {
                applyDmChannel(await groupDmApi.addMembers(channel.id, selectedIds, token))
                setGroupDmDialog({ kind: 'settings', channelId: channel.id })
              })}
              onClose={() => setGroupDmDialog({ kind: 'settings', channelId: channel.id })}
            />
          )
        }
        return (
          <GroupDmSettingsDialog
            key={channel.id}
            channel={channel}
            currentUserId={user.id}
            busy={groupDmBusy}
            onRename={(name) => void runGroupDmAction(t('Rename failed'), async () => {
              applyDmChannel(await groupDmApi.rename(channel.id, name, token))
            })}
            onRemoveMember={(memberId) => void runGroupDmAction(t('Remove failed'), async () => {
              await groupDmApi.removeMember(channel.id, memberId, token)
              applyDmChannel({ ...channel, members: members.filter((member) => member.id !== memberId) })
            })}
            onAddMembers={() => setGroupDmDialog({ kind: 'add', channelId: channel.id })}
            onLeave={() => void handleLeaveGroupDm(channel.id)}
            onClose={() => setGroupDmDialog(null)}
          />
        )
      })()}

      {removeFriendTarget && createPortal(
        <div className="modal-overlay" onClick={() => !removingFriend && setRemoveFriendTarget(null)}>
          <ModalSurface name={t('Remove friend')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => { if (!removingFriend) setRemoveFriendTarget(null) }}>
            <h2>{t('Remove friend?')}</h2>
            <p>
              {t('This will remove {{username}} from your friends list.', { username: removeFriendTarget.username })}
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setRemoveFriendTarget(null)}
                disabled={removingFriend}
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={confirmRemoveFriend}
                disabled={removingFriend}
              >
                {removingFriend ? t('Removing…') : t('Remove')}
              </button>
            </div>
          </ModalSurface>
        </div>,
        document.body
      )}

      <SocialInfoPanel onOpenCommunity={() => void openOfficialCommunity()} />

      {deleteDmConfirmMessageId &&
        createPortal(
          <div className="modal-overlay" onClick={() => setDeleteDmConfirmMessageId(null)}>
            <ModalSurface name={t('Delete message')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()} onEscape={() => setDeleteDmConfirmMessageId(null)}>
              <h2>{t('Delete message')}</h2>
              <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                {t('Are you sure you want to delete this message?')}
              </p>
              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setDeleteDmConfirmMessageId(null)}>
                  {t('Cancel')}
                </button>
                <button type="button" className="btn btn-danger" onClick={() => void removeDmMessage(deleteDmConfirmMessageId)}>
                  {t('Delete')}
                </button>
              </div>
            </ModalSurface>
          </div>,
          document.body
        )}
    </div>
  )
}

