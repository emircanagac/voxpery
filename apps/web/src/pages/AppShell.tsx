import { t } from '../i18n'
import { Outlet, useNavigate, useLocation } from 'react-router'
import { markStartup } from '../startupTiming'
import { skipToContent } from '../skipToContent'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import ActiveCallBar from '../components/ActiveCallBar'
import VoiceJoinCards from '../components/VoiceJoinCards'
import { usePhoneConversation } from '../hooks/usePhoneConversation'
import { unreadTotal } from '../unreadTotal'
import { useCompactLayout, useNarrowLayout } from '../hooks/useCompactLayout'
import QuickSwitcher, { type QuickSwitcherItem } from '../components/QuickSwitcher'
import { channelSwitcherItem, peopleSwitcherItems, serverSwitcherItem } from '../components/quickSwitcherItems'
import KeyboardShortcutsDialog from '../components/KeyboardShortcutsDialog'
import UserBar from '../components/UserBar'
import TopbarEventArt from '../components/TopbarEventArt'
import { useTopbarEventDates } from '../topbarEvents'
import SupportDock from '../components/SupportDock'
import WindowControls from '../components/WindowControls'
import { useToastStore } from '../stores/toast'
import { useConnectionLost } from '../hooks/useConnectionLost'
import { useBackgroundDesktopUpdate } from '../hooks/useBackgroundDesktopUpdate'
import { useChannelSubscriptions } from '../hooks/useChannelSubscriptions'
import { authApi, dmApi, friendApi, serverApi, type MessageWithAuthor, type User } from '../api'
import { upsertDmChannel } from '../friendsList'
import { loadDmList, noteDmListChange } from '../dmListSync'
import { refreshOncePerBurst } from '../refreshBurst'
import { withEditedDmMessage, withNewDmMessage, withoutDmMessage } from '../dmLastMessage'
import { playMessageNotificationSound, shouldPlayNotificationSound } from '../notificationSound'
import {
  isAppBackgrounded,
  shouldShowPushNotification,
  listenForNotificationClicks,
  setNotificationTargetHandler,
  showPushNotification,
} from '../pushNotifications'
import type { DmNotificationLocationState } from '../dmNotificationNavigation'
import { listenForDesktopQuit } from '../voiceExit'
import { openChannelChat, shownChatChannelId } from '../voiceChat'
import { showVoiceJoinNotice } from '../voiceJoinNotices'
import type { WsEventDataMap } from '../types'
import { isSocialDmViewVisible } from '../socialView'
import { isChannelKeptUnread, loadNotificationState } from '../notificationSync'
import { isBlocked, syncBlocks } from '../stores/blocks'
import { isTauri } from '../secureStorage'
import { getDesktopAppVersion, installUpdateOnQuit } from '../updater'
import { ROUTES } from '../routes'
import ConnectionBanner from '../components/ConnectionBanner'
import { setPersistedSocialView } from '../socialView'
import { applyProfileFields } from '../knownProfiles'
import { formatAppVersionBadge } from '../appVersion'
import { shellDocumentTitle, shellPlaceName } from './shellTitle'

const DELETED_UNREAD_SYNC_DELAY_MS = 500
const SOCIAL_FALLBACK_SYNC_INTERVAL_MS = 5 * 60 * 1000
const SOCIAL_FOREGROUND_STALE_MS = 30 * 1000
const BUILD_APP_VERSION = formatAppVersionBadge(import.meta.env.VITE_APP_VERSION)
const QUICK_SEARCH_SHORTCUT = typeof navigator !== 'undefined'
  && /mac/i.test(navigator.platform || navigator.userAgent)
  ? '⌘ K'
  : 'Ctrl K'
// The desktop window has no system title bar; this header is the title bar on every platform.
const IS_DESKTOP_WINDOW = isTauri()

export default function AppShell() {
  useEffect(() => markStartup('shell'), [])
  const { user } = useAuthStore()
  const userId = user?.id ?? null
  const myStatus = useAuthStore((s) => s.user?.status)
  const token = useAuthStore((s) => s.token)
  const { connect, subscribe, send, isConnected, onReconnect } = useSocketStore()
  const {
    setVoiceState,
    setVoiceControl,
    setMediaViewer,
    clearMediaViewerMembership,
    clearMediaViewersForPublisher,
    setJoinedVoiceChannelId,
    dmChannelIds,
    dmChannels,
    setDmChannelIds,
    setDmChannels,
    setDmUnreadFromChannels,
    friends,
    setFriends,
    setSocialDataReady,
    activeDmChannelId,
    setActiveServer,
    setActiveChannel,
    incrementDmUnread,
    clearDmUnread,
    setActiveDmChannelId,
    closeMobileSidebar,
  } = useAppStore(
    useShallow((s) => ({
      setVoiceState: s.setVoiceState,
      setVoiceControl: s.setVoiceControl,
      setMediaViewer: s.setMediaViewer,
      clearMediaViewerMembership: s.clearMediaViewerMembership,
      clearMediaViewersForPublisher: s.clearMediaViewersForPublisher,
      setJoinedVoiceChannelId: s.setJoinedVoiceChannelId,
      dmChannelIds: s.dmChannelIds,
      dmChannels: s.dmChannels,
      setDmChannelIds: s.setDmChannelIds,
      setDmChannels: s.setDmChannels,
      setDmUnreadFromChannels: s.setDmUnreadFromChannels,
      friends: s.friends,
      setFriends: s.setFriends,
      setSocialDataReady: s.setSocialDataReady,
      activeDmChannelId: s.activeDmChannelId,
      setActiveServer: s.setActiveServer,
      setActiveChannel: s.setActiveChannel,
      incrementDmUnread: s.incrementDmUnread,
      clearDmUnread: s.clearDmUnread,
      setActiveDmChannelId: s.setActiveDmChannelId,
      closeMobileSidebar: s.closeMobileSidebar,
    }))
  )
  const navigate = useNavigate()
  const location = useLocation()
  const currentPathnameRef = useRef(location.pathname)
  currentPathnameRef.current = location.pathname
  const pushToast = useToastStore((s) => s.pushToast)
  // A clicked notification opens what it was about, whether this window or the service worker
  // showed it, and also when the service worker had to open a new window for it.
  useEffect(() => {
    const removeHandler = setNotificationTargetHandler((target) => {
      window.focus()
      if (target.kind === 'server_channel' || target.kind === 'voice_channel') {
        const store = useAppStore.getState()
        store.setActiveServer(target.serverId)
        if (target.kind === 'voice_channel') store.setActiveChannel(target.channelId)
        else openChannelChat(target.channelId)
        navigate(ROUTES.servers)
        return
      }
      const state: DmNotificationLocationState = {
        dmNotificationAnchor: {
          channelId: target.channelId,
          messageId: target.messageId,
          notificationId: target.messageId ?? `${target.channelId}:${Date.now()}`,
        },
      }
      setPersistedSocialView('dm')
      useAppStore.getState().setActiveDmChannelId(target.channelId)
      navigate(ROUTES.dm, { state })
    })
    const stopListening = listenForNotificationClicks()
    const stopQuitListener = listenForDesktopQuit(installUpdateOnQuit)
    return () => {
      stopListening()
      stopQuitListener()
      removeHandler()
    }
  }, [navigate])

  const previousPathnameRef = useRef(location.pathname)
  const channels = useAppStore((s) => s.channels)
  const channelsByServerId = useAppStore((s) => s.channelsByServerId)
  const servers = useAppStore((s) => s.servers)
  const activeChannelId = useAppStore((s) => s.activeChannelId)
  const joinedVoiceChannelId = useAppStore((s) => s.joinedVoiceChannelId)
  useBackgroundDesktopUpdate(joinedVoiceChannelId !== null)
  const connectionLost = useConnectionLost()
  const previousUnreadCountRef = useRef(0)
  const desktopUnreadInitializedRef = useRef(false)
  const [showQuickSwitcher, setShowQuickSwitcher] = useState(false)
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false)
  const [compactSettingsTarget, setCompactSettingsTarget] = useState<HTMLDivElement | null>(null)
  const [desktopAppVersion, setDesktopAppVersion] = useState<string | null>(null)
  const appVersionBadge = BUILD_APP_VERSION ?? desktopAppVersion
  const socialSyncInFlightRef = useRef<Promise<void> | null>(null)
  const socialSyncQueuedRef = useRef(false)
  const lastSocialSyncAtRef = useRef(0)

  useEffect(() => {
    if (BUILD_APP_VERSION || !isTauri()) return
    let cancelled = false

    void getDesktopAppVersion().then((version) => {
      if (!cancelled) {
        setDesktopAppVersion(formatAppVersionBadge(version))
      }
    })

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!userId) return
    connect(token ?? null)
    const onResume = () => {
      if (document.visibilityState === 'visible') useSocketStore.getState().resumeConnection()
    }
    document.addEventListener('visibilitychange', onResume)
    window.addEventListener('pageshow', onResume)
    window.addEventListener('online', onResume)
    return () => {
      document.removeEventListener('visibilitychange', onResume)
      window.removeEventListener('pageshow', onResume)
      window.removeEventListener('online', onResume)
    }
  }, [connect, token, userId])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setShowQuickSwitcher(true)
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === '/') {
        event.preventDefault()
        setShowKeyboardShortcuts((open) => !open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    const syncUnreadFeedback = (state: ReturnType<typeof useAppStore.getState>) => {
      const totalUnreadCount = unreadTotal(state)
      if (!isTauri()) {
        previousUnreadCountRef.current = totalUnreadCount
        return
      }

      const isFirstDesktopSync = !desktopUnreadInitializedRef.current
      const effectiveUnreadCount = isFirstDesktopSync ? 0 : totalUnreadCount
      const unreadIncreasedSinceLastSync =
        !isFirstDesktopSync
        && totalUnreadCount > 0
        && totalUnreadCount > previousUnreadCountRef.current

      previousUnreadCountRef.current = totalUnreadCount
      desktopUnreadInitializedRef.current = true

      void invoke('desktop_update_unread_feedback', {
        unreadCount: effectiveUnreadCount,
        unreadIncreased: unreadIncreasedSinceLastSync,
      }).catch(() => {
        // Keep browser title as fallback even if native desktop feedback fails.
      })
    }

    syncUnreadFeedback(useAppStore.getState())

    const unsubscribe = useAppStore.subscribe((state, prev) => {
      if (
        state.dmUnread !== prev.dmUnread
        || state.dmChannels !== prev.dmChannels
        || state.serverUnreadByChannel !== prev.serverUnreadByChannel
        || state.serverMentionsByChannel !== prev.serverMentionsByChannel
        || state.friendRequests !== prev.friendRequests
        || state.ownershipOffers !== prev.ownershipOffers
        || state.channelsByServerId !== prev.channelsByServerId
        || state.servers !== prev.servers
        || state.mutedServerIds !== prev.mutedServerIds
        || state.mutedChannelIds !== prev.mutedChannelIds
        || state.mutedDmChannelIds !== prev.mutedDmChannelIds
      ) {
        syncUnreadFeedback(state)
      }
    })

    return () => unsubscribe()
  }, [])

  const syncServerUnread = useCallback(() => loadNotificationState(token, () => {
    const openId = shownChatChannelId(useAppStore.getState())
    const beingRead = currentPathnameRef.current.startsWith(ROUTES.servers) && !isAppBackgrounded()
    return openId && beingRead && !isChannelKeptUnread(openId) ? openId : null
  }), [token])

  const syncSocial = useCallback(async function runSocialSync(force = false) {
    if (!userId) return
    if (!force && Date.now() - lastSocialSyncAtRef.current < SOCIAL_FOREGROUND_STALE_MS) return
    if (socialSyncInFlightRef.current) {
      if (force) socialSyncQueuedRef.current = true
      return socialSyncInFlightRef.current
    }

    // Messages of blocked people do not count as unread.
    syncBlocks(token).then((changed) => changed ? syncServerUnread() : undefined).catch(() => {
      // Keep the latest list; a server from before 1.1.0 has none.
    })
    const request = loadDmList(token, friendApi.list(token)).then(([channels, friendList]) => {
      setDmChannelIds(channels.map((c) => c.id))
      setDmChannels(channels)
      setDmUnreadFromChannels(channels)
      setFriends(friendList)
      setSocialDataReady(true)
      lastSocialSyncAtRef.current = Date.now()
    }).catch(() => {
      // Keep the latest snapshot on transient failures.
    }).finally(() => {
      if (socialSyncInFlightRef.current === request) socialSyncInFlightRef.current = null
      if (socialSyncQueuedRef.current) {
        socialSyncQueuedRef.current = false
        window.setTimeout(() => { void runSocialSync(true) }, 0)
      }
    })
    socialSyncInFlightRef.current = request
    return request
  }, [setDmChannelIds, setDmChannels, setDmUnreadFromChannels, setFriends, setSocialDataReady, syncServerUnread, token, userId])

  useEffect(() => {
    if (!userId) return
    void syncSocial(true)
    const id = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void syncSocial()
    }, SOCIAL_FALLBACK_SYNC_INTERVAL_MS)
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void syncSocial()
    }
    const unsubscribeReconnect = onReconnect(() => {
      void syncSocial(true)
    })
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearInterval(id)
      unsubscribeReconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [onReconnect, syncSocial, userId])

  // A message deleted before it was read takes its badge along, and the row of its conversation
  // shows the one before it. Both are only known on the server, so they are asked for again, once
  // for a burst of deletions.
  useEffect(() => {
    if (!userId) return
    const timers: { channel?: number; dm?: number } = {}
    const unsubscribe = subscribe((event) => {
      if (event?.type !== 'MessageDeleted') return
      const { dmUnread, serverUnreadByChannel, dmChannels: listed } = useAppStore.getState()
      const remaining = withoutDmMessage(listed, event.data.message_id)
      if (remaining !== listed) setDmChannels(remaining)
      const channelId = event.data.channel_id
      const reload = (kind: 'channel' | 'dm', load: () => Promise<unknown>) => {
        window.clearTimeout(timers[kind])
        timers[kind] = window.setTimeout(() => { load().catch(() => {}) }, DELETED_UNREAD_SYNC_DELAY_MS)
      }
      if (dmUnread[channelId] || remaining !== listed) reload('dm', () => syncSocial(true) ?? Promise.resolve())
      if (serverUnreadByChannel[channelId]) {
        reload('channel', syncServerUnread)
      }
    })
    return () => {
      unsubscribe()
      window.clearTimeout(timers.channel)
      window.clearTimeout(timers.dm)
    }
  }, [setDmChannels, subscribe, syncServerUnread, syncSocial, userId])

  useChannelSubscriptions(dmChannelIds, isConnected, send)

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    let running = false
    let queued = false
    const refresh = async () => {
      if (running) { queued = true; return }
      running = true
      do {
        queued = false
        try {
          const [list, profile] = await Promise.allSettled([serverApi.list(token), authApi.getMe(token)])
          if (!cancelled && !queued && useAuthStore.getState().user?.id === userId) {
            if (list.status === 'fulfilled') useAppStore.getState().setServers(list.value)
            if (profile.status === 'fulfilled') useAuthStore.getState().setUser(profile.value)
          }
        } catch { /* A reconnect retries a failed membership refresh. */ }
      } while (queued && !cancelled)
      running = false
    }
    const unsubscribe = subscribe((event: unknown) => {
      const e = event as { type?: string; data?: { user_id?: string; user?: { id?: string } } }
      if ((e.type === 'MemberJoined' || e.type === 'MemberLeft') && e.data?.user_id === userId) void refresh()
      if (e.type === 'UserUpdated' && e.data?.user?.id === userId) void refresh()
    })
    const unsubscribeReconnect = onReconnect(() => { void refresh() })
    return () => { cancelled = true; unsubscribe(); unsubscribeReconnect() }
  }, [onReconnect, subscribe, token, userId])

  useEffect(() => {
    const unsub = subscribe((evt: unknown) => {
      try {
        const e = evt as { type?: string; data?: { user?: User; user_id?: string; channel_id?: string | null; server_id?: string | null; channel_active_since_ms?: number | null; status?: string; status_message?: User['status_message']; muted?: boolean; deafened?: boolean; server_muted?: boolean; server_deafened?: boolean; screen_sharing?: boolean; camera_on?: boolean; viewer_id?: string; publisher_id?: string; watching?: boolean; message?: { author?: { user_id?: string } } } }
        if (e?.type === 'VoiceStateUpdate') {
          const { user_id, channel_id, server_id, channel_active_since_ms } = e.data ?? {}
          if (user_id) {
            setVoiceState(user_id, channel_id ?? null, channel_active_since_ms ?? null)
            useAppStore.getState().setVoiceStateServerId(user_id, server_id ?? null)
            useAppStore.setState(state => ({ voiceActivityConnectionIds: {
              ...state.voiceActivityConnectionIds, [user_id]: useSocketStore.getState().connectionId,
            } }))
            if (!channel_id) clearMediaViewerMembership(user_id)
            // Only a departure is mirrored: joining is recorded by the device that joined, so a
            // session on another tab or device does not mark this one as connected.
            if (user_id === userId && !channel_id) {
              setJoinedVoiceChannelId(null)
            }
          }
        }
        if (e?.type === 'VoiceChannelJoined') {
          showVoiceJoinNotice(e.data as WsEventDataMap['VoiceChannelJoined'], myStatus)
        }
        if (e?.type === 'PresenceUpdate') {
          const { user_id, status, status_message } = e.data ?? {}
          if (!user_id || !status) return
          applyProfileFields(user_id, { status, status_message: status_message ?? null })
        }
        if (e?.type === 'VoiceControlUpdate') {
          const { user_id, muted, deafened, server_muted, server_deafened, screen_sharing, camera_on } = e.data ?? {}
          if (user_id) {
            setVoiceControl(user_id, !!muted, !!deafened, !!screen_sharing, !!server_muted, !!server_deafened)
            useAppStore.getState().setVoiceCamera(user_id, !!camera_on)
            if (!screen_sharing) clearMediaViewersForPublisher('screen', user_id)
            if (!camera_on) clearMediaViewersForPublisher('camera', user_id)
          }
        }
        if (e?.type === 'ScreenShareViewerUpdate' || e?.type === 'CameraViewerUpdate') {
          const { viewer_id, publisher_id, watching } = e.data ?? {}
          if (viewer_id && publisher_id) {
            setMediaViewer(e.type === 'CameraViewerUpdate' ? 'camera' : 'screen', publisher_id, viewer_id, !!watching)
          }
        }
        if (e?.type === 'UserUpdated') {
          const updatedUser = e.data?.user
          if (!updatedUser || !updatedUser.id) return

          const currentUser = useAuthStore.getState().user
          if (currentUser?.id === updatedUser.id) {
            useAuthStore.getState().setUser({
              ...currentUser,
              username: updatedUser.username ?? currentUser.username,
              avatar_url: updatedUser.avatar_url ?? undefined,
              banner_url: updatedUser.banner_url ?? null,
              // The event carries what others see; the user's own choice comes with the refresh above.
            })
          }

          applyProfileFields(updatedUser.id, {
            username: updatedUser.username,
            avatar_url: updatedUser.avatar_url ?? null,
            banner_url: updatedUser.banner_url ?? null,
            about_me: updatedUser.about_me,
            status: updatedUser.status,
            status_message: updatedUser.status_message ?? null,
          })
        }
        if (e?.type === 'DmRead') {
          const payload = e.data as { channel_id?: string; user_id?: string }
          if (payload?.user_id === userId && payload.channel_id) {
            clearDmUnread(payload.channel_id)
          }
        }
        if (e?.type === 'FriendUpdate') {
          const payload = e.data as { user_id?: string }
          if (!payload.user_id || payload.user_id === userId) {
            refreshOncePerBurst('social', () => void syncSocial(true))
          }
        }
        if (e?.type === 'DmGroupRemoved') {
          const { channel_id: groupId } = e.data as WsEventDataMap['DmGroupRemoved']
          const group = useAppStore.getState().dmChannels.find((channel) => channel.id === groupId)
          pushToast({
            level: 'info',
            title: t('You were removed from a group'),
            message: group ? t('You are no longer in “{{name}}”.', { name: group.peer_username }) : t('You are no longer in the group.'),
          })
        }
        if (e?.type === 'DmChannelsUpdated') {
          // Group DM created, renamed or its membership changed.
          refreshOncePerBurst('social', () => void syncSocial(true))
        }
        if (e?.type === 'MessageUpdated') {
          const edited = (e.data as WsEventDataMap['MessageUpdated']).message
          const listed = useAppStore.getState().dmChannels
          const next = withEditedDmMessage(listed, edited)
          if (next !== listed) setDmChannels(next)
        }
        if (e?.type === 'NewMessage') {
          const payload = e?.data as { channel_id?: string; channel_type?: string; message?: MessageWithAuthor }
          const channelId = payload?.channel_id
          const channelType = payload?.channel_type
          const incomingMessage = payload?.message
          const authorId = incomingMessage?.author?.user_id
          if (!channelId || channelType !== 'dm') return
          if (authorId && authorId === userId) {
            // Written here or on another device of the user: the row follows, nothing is unread.
            if (incomingMessage) setDmChannels(withNewDmMessage(useAppStore.getState().dmChannels, channelId, incomingMessage))
            return
          }

          void (async () => {
            let currentChannels = useAppStore.getState().dmChannels
            let channel = currentChannels.find((c) => c.id === channelId)
            let dmIds = dmChannelIds
            if (!channel) {
              try {
                const [latest] = await loadDmList(token, Promise.resolve())
                currentChannels = latest
                dmIds = latest.map((c) => c.id)
                setDmChannels(latest)
                setDmChannelIds(dmIds)
                setDmUnreadFromChannels(latest)
                channel = latest.find((c) => c.id === channelId)
              } catch {
                // ignore refresh failure
              }
            }

            if (!channel && authorId) {
              try {
                const created = await dmApi.getOrCreateChannel(authorId, token)
                noteDmListChange()
                channel = created
                const next = upsertDmChannel(currentChannels, created)
                currentChannels = next
                dmIds = next.map((c) => c.id)
                setDmChannels(next)
                setDmChannelIds(dmIds)
              } catch {
                // ignore fallback channel creation failure
              }
            }

            if (!channel || !dmIds.includes(channel.id)) return

            let unreadHandled = false

            if (channel.id !== channelId && activeDmChannelId !== channel.id) {
              clearDmUnread(channelId)
              incrementDmUnread(channel.id)
              unreadHandled = true
            }

            if (incomingMessage) {
              const nextChannels = withNewDmMessage(currentChannels, channel.id, incomingMessage)
              setDmChannels(nextChannels)
              setDmChannelIds(nextChannels.map((c) => c.id))
            }
            // In a group, a blocked person's message stands folded and calls for no attention.
            if (isBlocked(authorId)) return

            const canAutoReadActiveDm =
              isSocialDmViewVisible(currentPathnameRef.current)
              && useAppStore.getState().activeDmChannelId === channel.id
              && !isAppBackgrounded()

            if (canAutoReadActiveDm) {
              clearDmUnread(channel.id)
              return
            }

            if (!unreadHandled) {
              incrementDmUnread(channel.id)
            }

            if (!useAppStore.getState().mutedDmChannelIds.includes(channel.id)) {
              if (shouldPlayNotificationSound(myStatus)) {
                playMessageNotificationSound()
              }
              if (shouldShowPushNotification(myStatus)) {
                showPushNotification({
                  title: incomingMessage?.author?.username ?? channel.peer_username,
                  body: t('sent you a direct message'),
                  tag: `dm:${channel.id}`,
                  target: { kind: 'dm', channelId: channel.id, messageId: incomingMessage?.id ?? null },
                })
              }
            }
          })()
        }
      } catch (err) {
        console.error('AppShell WS handler error:', err)
      }
    })
    return () => unsub()
  }, [activeDmChannelId, clearDmUnread, clearMediaViewerMembership, clearMediaViewersForPublisher, dmChannelIds, dmChannels, incrementDmUnread, location.pathname, myStatus, navigate, pushToast, setActiveDmChannelId, setDmChannelIds, setDmChannels, setDmUnreadFromChannels, setFriends, setJoinedVoiceChannelId, setMediaViewer, setVoiceControl, setVoiceState, subscribe, syncSocial, token, userId])
  const activeChannel = useMemo(() => channels.find((c) => c.id === activeChannelId), [channels, activeChannelId])
  // Prefer the voice channel the user is viewing so switching channels leaves current and joins the new one.
  const selectedVoiceChannelId =
    (activeChannel?.channel_type === 'voice' ? activeChannel.id : null) ??
    joinedVoiceChannelId ??
    null
  const isFriendsOrDm =
    location.pathname === ROUTES.home || location.pathname === ROUTES.dm
  const isCompactLayout = useCompactLayout()
  const isNarrowLayout = useNarrowLayout()
  const activeServerId = useAppStore((s) => s.activeServerId)
  const isServerView =
    location.pathname === ROUTES.servers || location.pathname.startsWith(`${ROUTES.servers}/`)
  const openVoiceChatId = useAppStore((s) => s.openVoiceChatId)
  // On narrow layouts the chat of a voice channel covers it; a watched stream then floats, as
  // it does over text channels.
  const voiceChatCoversStage = isNarrowLayout && !!activeChannelId && openVoiceChatId === activeChannelId
  const showVoiceStage = isServerView && !!activeChannelId && !voiceChatCoversStage
  const activeDm = useMemo(
    () => dmChannels.find((channel) => channel.id === activeDmChannelId) ?? null,
    [activeDmChannelId, dmChannels],
  )
  const unreadCount = useAppStore(unreadTotal)
  const listOpen = useAppStore((s) => s.mobileSidebarPanel !== 'none')
  const conversationOpen = isServerView ? !!activeChannel : location.pathname === ROUTES.dm && !!activeDm
  const voiceChatOpen = isServerView && activeChannel?.channel_type === 'voice' && voiceChatCoversStage
  useTopbarEventDates()
  usePhoneConversation(!isCompactLayout || listOpen || !conversationOpen ? 0 : voiceChatOpen ? 2 : 1, () => {
    const store = useAppStore.getState()
    if (voiceChatOpen) store.setOpenVoiceChat(null)
    else store.setMobileSidebarPanel(isServerView ? 'channels' : 'social')
  })
  const titleView = isServerView ? 'server' : location.pathname === ROUTES.dm ? 'dm' : location.pathname === ROUTES.home ? 'friends' : 'other'
  const titlePlace = shellPlaceName({ view: titleView, channel: activeChannel, dm: activeDm })
  useEffect(() => {
    document.title = shellDocumentTitle(unreadCount, titlePlace)
  }, [titlePlace, unreadCount])
  useEffect(() => () => { document.title = 'Voxpery' }, [])
  const quickSwitcherItems = useMemo<QuickSwitcherItem[]>(() => {

    const channelItems: QuickSwitcherItem[] = Object.values(channelsByServerId)
      .flatMap((serverChannels) => serverChannels)
      .map((channel) => channelSwitcherItem(
        channel,
        servers.find((server) => server.id === channel.server_id)?.name ?? t('Server'),
      ))

    return [...peopleSwitcherItems(dmChannels, friends, connectionLost), ...servers.map(serverSwitcherItem), ...channelItems]
  }, [channelsByServerId, connectionLost, dmChannels, friends, servers])

  const handleQuickSwitchSelect = (item: QuickSwitcherItem) => {
    setShowQuickSwitcher(false)

    if (item.kind === 'dm') {
      const dmChannelId = item.id.replace('dm:', '')
      setPersistedSocialView('dm')
      setActiveDmChannelId(dmChannelId)
      clearDmUnread(dmChannelId)
      navigate(ROUTES.dm)
      return
    }

    if (item.kind === 'friend') {
      navigate(ROUTES.dm, { state: { openDmUserId: item.id.replace('friend:', '') } })
      return
    }

    if (item.kind === 'server') {
      const serverId = item.id.replace('server:', '')
      const serverChannels = channelsByServerId[serverId] ?? []
      const defaultChannelId = serverChannels.find((channel) => channel.channel_type === 'text')?.id ?? serverChannels[0]?.id ?? null
      setActiveServer(serverId)
      setActiveChannel(defaultChannelId)
      navigate(ROUTES.servers)
      return
    }

    const channelId = item.id.replace('channel:', '')
    const channel = Object.values(channelsByServerId)
      .flatMap((serverChannels) => serverChannels)
      .find((entry) => entry.id === channelId)
    if (!channel) return
    setActiveServer(channel.server_id)
    // A voice channel with unread messages opens with its chat.
    if ((useAppStore.getState().serverUnreadByChannel[channel.id] ?? 0) > 0) openChannelChat(channel.id)
    else setActiveChannel(channel.id)
    navigate(ROUTES.servers)
  }

  useEffect(() => {
    if (previousPathnameRef.current === location.pathname) {
      return
    }

    previousPathnameRef.current = location.pathname

    // Read now, not from the last render: the drawer may have opened since, as when the address of
    // the server's channel follows right after the server was picked.
    const { mobileSidebarPanel } = useAppStore.getState()
    const isMatchingMobilePanel =
      (isFriendsOrDm && mobileSidebarPanel === 'social') ||
      (isServerView && mobileSidebarPanel === 'channels')

    if (isMatchingMobilePanel) {
      return
    }

    closeMobileSidebar()
  }, [closeMobileSidebar, isFriendsOrDm, isServerView, location.pathname])

  return (
    <div className={`shell-layout${isFriendsOrDm ? ' shell-layout-social' : ''}`}>
      <a className="skip-link" href="#app-content" onClick={(event) => { if (skipToContent()) event.preventDefault() }}>{t('Skip to content')}</a>
      <header
        className={`shell-topbar${IS_DESKTOP_WINDOW ? ' shell-topbar--desktop' : ''}`}
        data-tauri-drag-region={IS_DESKTOP_WINDOW ? 'deep' : undefined}
      >
        <div className="shell-left">
          <button type="button" className="shell-brand" onClick={() => navigate(ROUTES.home)}>
            <img src="/voxpery-logo.svg" alt="" className="shell-brand-logo" width={32} height={32} />
            <TopbarEventArt place="logo" />
            <span>{t('Voxpery')}</span>
            {appVersionBadge && (
              <span className="shell-brand-release" title={t('Running build {{appVersionBadge}}', { appVersionBadge })}>
                {appVersionBadge}
              </span>
            )}
          </button>
          <TopbarEventArt place="sides" />
        </div>
        <div className="shell-topbar-center">
          <button
            type="button"
            className="shell-quick-switch-btn"
            onClick={() => setShowQuickSwitcher(true)}
            title={t('Search people, servers and channels')}
          >
            <Search size={14} />
            <span className="shell-quick-switch-label">{t('Quick Search')}</span>
            <span className="shell-quick-switch-mobile-label">{t('Search')}</span>
            <span className="shell-quick-switch-shortcut">{QUICK_SEARCH_SHORTCUT}</span>
          </button>
          <TopbarEventArt place="search" />
        </div>
        <div className="shell-topbar-right">
          <TopbarEventArt place="sides" />
          <div className="shell-mobile-settings" ref={setCompactSettingsTarget} />
          {IS_DESKTOP_WINDOW && <WindowControls />}
        </div>
      </header>
      <ConnectionBanner />
      <main className="shell-content" id="app-content">
        <Outlet />
      </main>
      {/* Voice call bar — fixed to bottom of chat area, visible in both server and DM views */}
      <section className="callbar-overlay" aria-label={t('Voice')}>
        <ActiveCallBar
          selectedVoiceChannelId={selectedVoiceChannelId}
          activeChannelId={showVoiceStage ? activeChannelId : null}
          idle={(
            <VoiceJoinCards
              viewedServerId={isServerView ? activeServerId : null}
              friendsShownElsewhere={location.pathname === ROUTES.home && !isNarrowLayout}
              isCompact={isCompactLayout}
            />
          )}
        />
      </section>
      <SupportDock />
      {/* User profile bar — stays in left sidebar */}
      <div className="left-bottom-panel">
        <UserBar compactSettingsTarget={compactSettingsTarget} />
      </div>
      {showKeyboardShortcuts && <KeyboardShortcutsDialog onClose={() => setShowKeyboardShortcuts(false)} />}
      {showQuickSwitcher && (
        <QuickSwitcher
          items={quickSwitcherItems}
          onClose={() => setShowQuickSwitcher(false)}
          onSelect={handleQuickSwitchSelect}
        />
      )}
    </div>
  )
}

