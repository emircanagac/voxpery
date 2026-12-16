import { t } from '../i18n'
import { Outlet, useNavigate, useLocation } from 'react-router'
import { markStartup } from '../startupTiming'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, Search } from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import ActiveCallBar from '../components/ActiveCallBar'
import QuickSwitcher, { type QuickSwitcherItem } from '../components/QuickSwitcher'
import { channelSwitcherItem } from '../components/quickSwitcherItems'
import DesktopAppPrompt from '../components/DesktopAppPrompt'
import KeyboardShortcutsDialog from '../components/KeyboardShortcutsDialog'
import UserBar from '../components/UserBar'
import { ProjectSupportLink } from '../components/SocialInfoPanel'
import WindowControls from '../components/WindowControls'
import { useToastStore } from '../stores/toast'
import { useDesktopUpdateInstall } from '../hooks/useDesktopUpdateInstall'
import { useChannelSubscriptions } from '../hooks/useChannelSubscriptions'
import { authApi, dmApi, friendApi, serverApi, type DmChannel, type Friend, type User } from '../api'
import { touchDmChannelActivity, upsertDmChannel } from '../friendsList'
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
import { isSocialDmViewVisible } from '../socialView'
import { isTauri } from '../secureStorage'
import {
  checkForUpdates,
  DESKTOP_UPDATE_STATUS_EVENT,
  getDesktopAppVersion,
  type DesktopUpdateStatusDetail,
  type UpdateResult,
} from '../updater'
import { ROUTES } from '../routes'
import ConnectionBanner from '../components/ConnectionBanner'
import { setPersistedSocialView } from '../socialView'
import { formatAppVersionBadge } from '../appVersion'
import { shellDocumentTitle, shellPlaceName } from './shellTitle'

const DESKTOP_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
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
    setScreenShareViewer,
    clearScreenShareViewerMembership,
    clearScreenShareViewersForPublisher,
    setJoinedVoiceChannelId,
    dmChannelIds,
    dmChannels,
    setDmChannelIds,
    setDmChannels,
    setDmUnreadFromChannels,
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
      setScreenShareViewer: s.setScreenShareViewer,
      clearScreenShareViewerMembership: s.clearScreenShareViewerMembership,
      clearScreenShareViewersForPublisher: s.clearScreenShareViewersForPublisher,
      setJoinedVoiceChannelId: s.setJoinedVoiceChannelId,
      dmChannelIds: s.dmChannelIds,
      dmChannels: s.dmChannels,
      setDmChannelIds: s.setDmChannelIds,
      setDmChannels: s.setDmChannels,
      setDmUnreadFromChannels: s.setDmUnreadFromChannels,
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
      if (target.kind === 'server_channel') {
        const store = useAppStore.getState()
        store.setActiveServer(target.serverId)
        store.setActiveChannel(target.channelId)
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
    const stopQuitListener = listenForDesktopQuit()
    return () => {
      stopListening()
      stopQuitListener()
      removeHandler()
    }
  }, [navigate])

  const [desktopUpdate, setDesktopUpdate] = useState<UpdateResult | null>(null)
  const {
    installing: installingDesktopUpdate,
    statusLabel: desktopUpdateStatus,
    install: installDesktopUpdateNow,
  } = useDesktopUpdateInstall()
  const lastDesktopUpdateToastVersionRef = useRef<string | null>(null)
  const previousPathnameRef = useRef(location.pathname)
  const channels = useAppStore((s) => s.channels)
  const channelsByServerId = useAppStore((s) => s.channelsByServerId)
  const servers = useAppStore((s) => s.servers)
  const activeChannelId = useAppStore((s) => s.activeChannelId)
  const joinedVoiceChannelId = useAppStore((s) => s.joinedVoiceChannelId)
  const previousUnreadCountRef = useRef(0)
  const desktopUnreadInitializedRef = useRef(false)
  const [showQuickSwitcher, setShowQuickSwitcher] = useState(false)
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false)
  const [unreadTotal, setUnreadTotal] = useState(0)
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
    if (!isTauri()) return
    let cancelled = false
    const applyUpdateResult = (result: UpdateResult) => {
      if (cancelled) return
      setDesktopUpdate((previous) => {
        if (result.available) return result
        if (result.error && previous?.available) return previous
        return result
      })
      if (
        result.available
        && lastDesktopUpdateToastVersionRef.current !== result.version
      ) {
        lastDesktopUpdateToastVersionRef.current = result.version
        pushToast({
          level: 'info',
          title: t('Update available'),
          message: t('Voxpery {{version}} can be installed when you are ready.', { version: result.version }),
        })
      }
    }
    const onUpdateStatus = (event: Event) => {
      const detail = (event as CustomEvent<DesktopUpdateStatusDetail>).detail
      if (!detail) return
      applyUpdateResult(detail.result)
    }
    window.addEventListener(DESKTOP_UPDATE_STATUS_EVENT, onUpdateStatus as EventListener)
    const run = async () => {
      const result = await checkForUpdates()
      applyUpdateResult(result)
    }
    void run()
    const intervalId = window.setInterval(() => {
      void run()
    }, DESKTOP_UPDATE_CHECK_INTERVAL_MS)
    return () => {
      cancelled = true
      window.removeEventListener(DESKTOP_UPDATE_STATUS_EVENT, onUpdateStatus as EventListener)
      window.clearInterval(intervalId)
    }
  }, [pushToast])

  useEffect(() => {
    const syncUnreadFeedback = (state: ReturnType<typeof useAppStore.getState>) => {
      const dmTotal = state.dmChannels.reduce(
        (sum, channel) => sum + (state.dmUnread[channel.id] ?? 0),
        0,
      )
      const serverTotal = state.servers.reduce((sum, server) => {
        if (state.mutedServerIds.includes(server.id)) return sum
        const serverChannels = state.channelsByServerId[server.id] ?? []
        const serverUnread = serverChannels.reduce(
          (serverSum, channel) => {
            if (state.mutedChannelIds.includes(channel.id)) {
              return serverSum + (state.serverMentionsByChannel[channel.id] ?? 0)
            }
            return serverSum + (state.serverUnreadByChannel[channel.id] ?? 0)
          },
          0,
        )
        return sum + serverUnread
      }, 0)
      const totalUnreadCount = dmTotal + serverTotal + state.incomingRequestCount
      setUnreadTotal(totalUnreadCount)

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
        || state.incomingRequestCount !== prev.incomingRequestCount
        || state.channelsByServerId !== prev.channelsByServerId
        || state.servers !== prev.servers
        || state.mutedServerIds !== prev.mutedServerIds
        || state.mutedChannelIds !== prev.mutedChannelIds
      ) {
        syncUnreadFeedback(state)
      }
    })

    return () => unsubscribe()
  }, [])

  const syncSocial = useCallback(async function runSocialSync(force = false) {
    if (!userId) return
    if (!force && Date.now() - lastSocialSyncAtRef.current < SOCIAL_FOREGROUND_STALE_MS) return
    if (socialSyncInFlightRef.current) {
      if (force) socialSyncQueuedRef.current = true
      return socialSyncInFlightRef.current
    }

    const request = Promise.all([
      dmApi.listChannels(token),
      friendApi.list(token),
    ]).then(([channels, friendList]) => {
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
  }, [setDmChannelIds, setDmChannels, setDmUnreadFromChannels, setFriends, setSocialDataReady, token, userId])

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
        const e = evt as { type?: string; data?: { user?: User; user_id?: string; channel_id?: string | null; server_id?: string | null; channel_active_since_ms?: number | null; status?: string; muted?: boolean; deafened?: boolean; server_muted?: boolean; server_deafened?: boolean; screen_sharing?: boolean; camera_on?: boolean; viewer_id?: string; publisher_id?: string; watching?: boolean; message?: { author?: { user_id?: string } } } }
        if (e?.type === 'VoiceStateUpdate') {
          const { user_id, channel_id, server_id, channel_active_since_ms } = e.data ?? {}
          if (user_id) {
            setVoiceState(user_id, channel_id ?? null, channel_active_since_ms ?? null)
            useAppStore.getState().setVoiceStateServerId(user_id, server_id ?? null)
            useAppStore.setState(state => ({ voiceActivityConnectionIds: {
              ...state.voiceActivityConnectionIds, [user_id]: useSocketStore.getState().connectionId,
            } }))
            if (!channel_id) clearScreenShareViewerMembership(user_id)
            // Only a departure is mirrored: joining is recorded by the device that joined, so a
            // session on another tab or device does not mark this one as connected.
            if (user_id === userId && !channel_id) {
              setJoinedVoiceChannelId(null)
            }
          }
        }
        if (e?.type === 'PresenceUpdate') {
          const { user_id, status } = e.data ?? {}
          if (!user_id || !status) return
          const store = useAppStore.getState()
          const members = store.members ?? []
          if (members.some((m) => m.user_id === user_id)) {
            store.setMembers(
              members.map((m) => (m.user_id === user_id ? { ...m, status } : m)),
            )
          }

          Object.entries(store.membersByServerId ?? {}).forEach(([serverId, serverMembers]) => {
            if (!serverMembers.some((member) => member.user_id === user_id)) return
            store.setMembersForServer(
              serverId,
              serverMembers.map((member) =>
                member.user_id === user_id ? { ...member, status } : member,
              ),
            )
          })

          const currentFriends = store.friends ?? []
          if (currentFriends.some((f) => f.id === user_id)) {
            setFriends(
              currentFriends.map((f: Friend) => (f.id === user_id ? { ...f, status } : f)),
            )
          }

          const currentDmChannels = store.dmChannels ?? []
          if (currentDmChannels.some((c) => c.peer_id === user_id)) {
            setDmChannels(
              currentDmChannels.map((c: DmChannel) =>
                c.peer_id === user_id ? { ...c, peer_status: status } : c,
              ),
            )
          }
        }
        if (e?.type === 'VoiceControlUpdate') {
          const { user_id, muted, deafened, server_muted, server_deafened, screen_sharing, camera_on } = e.data ?? {}
          if (user_id) {
            setVoiceControl(user_id, !!muted, !!deafened, !!screen_sharing, !!server_muted, !!server_deafened)
            useAppStore.getState().setVoiceCamera(user_id, !!camera_on)
            if (!screen_sharing) clearScreenShareViewersForPublisher(user_id)
          }
        }
        if (e?.type === 'ScreenShareViewerUpdate') {
          const { viewer_id, publisher_id, watching } = e.data ?? {}
          if (viewer_id && publisher_id) {
            setScreenShareViewer(publisher_id, viewer_id, !!watching)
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
              status: updatedUser.status ?? currentUser.status,
            })
          }

          const store = useAppStore.getState()
          const members = store.members ?? []

          // Update in server members list (if viewing a server)
          if (members.some((m) => m.user_id === updatedUser.id)) {
            store.setMembers(
              members.map((m) =>
                m.user_id === updatedUser.id ? { ...m, username: updatedUser.username ?? m.username, avatar_url: updatedUser.avatar_url ?? null, status: updatedUser.status ?? m.status } : m
              )
            )
          }

          // Update cached server members lists
          Object.entries(store.membersByServerId ?? {}).forEach(([serverId, serverMembers]) => {
            if (!serverMembers.some((member) => member.user_id === updatedUser.id)) return
            store.setMembersForServer(
              serverId,
              serverMembers.map((member) =>
                member.user_id === updatedUser.id
                  ? {
                    ...member,
                    username: updatedUser.username ?? member.username,
                    avatar_url: updatedUser.avatar_url ?? null,
                    status: updatedUser.status ?? member.status,
                  }
                  : member,
              ),
            )
          })

          // Update in friends list
          const currentFriends = store.friends ?? []
          setFriends(
            currentFriends.map((f: Friend) => (f.id === updatedUser.id ? { ...f, ...updatedUser, avatar_url: updatedUser.avatar_url ?? null } : f))
          )

          // Update in DM channels
          const currentDmChannels = store.dmChannels ?? []
          setDmChannels(
            currentDmChannels.map((c: DmChannel) => {
              if (c.peer_id === updatedUser.id) {
                return {
                  ...c,
                  peer_username: updatedUser.username ?? c.peer_username,
                  peer_avatar_url: updatedUser.avatar_url ?? null,
                }
              }
              return c
            })
          )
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
            void syncSocial(true)
          }
        }
        if (e?.type === 'DmChannelsUpdated') {
          // Group DM created, renamed or its membership changed.
          void syncSocial(true)
        }
        if (e?.type === 'NewMessage') {
          const payload = e?.data as { channel_id?: string; channel_type?: string; message?: { id?: string; created_at?: string; author?: { user_id?: string; username?: string } } }
          const channelId = payload?.channel_id
          const channelType = payload?.channel_type
          const incomingMessage = payload?.message
          const authorId = incomingMessage?.author?.user_id
          if (!channelId || channelType !== 'dm') return
          if (authorId && authorId === userId) return

          void (async () => {
            let currentChannels = useAppStore.getState().dmChannels
            let channel = currentChannels.find((c) => c.id === channelId)
            let dmIds = dmChannelIds
            if (!channel) {
              try {
                const latest = await dmApi.listChannels(token)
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

            const nextChannels = touchDmChannelActivity(
              currentChannels,
              channel.id,
              incomingMessage?.created_at ?? new Date().toISOString(),
            )
            setDmChannels(nextChannels)
            setDmChannelIds(nextChannels.map((c) => c.id))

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

            if (!canAutoReadActiveDm) {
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
  }, [activeDmChannelId, clearDmUnread, clearScreenShareViewerMembership, clearScreenShareViewersForPublisher, dmChannelIds, dmChannels, incrementDmUnread, location.pathname, myStatus, navigate, pushToast, setActiveDmChannelId, setDmChannelIds, setDmChannels, setDmUnreadFromChannels, setFriends, setJoinedVoiceChannelId, setScreenShareViewer, setVoiceControl, setVoiceState, subscribe, syncSocial, token, userId])
  const activeChannel = useMemo(() => channels.find((c) => c.id === activeChannelId), [channels, activeChannelId])
  // Prefer the voice channel the user is viewing so switching channels leaves current and joins the new one.
  const selectedVoiceChannelId =
    (activeChannel?.channel_type === 'voice' ? activeChannel.id : null) ??
    joinedVoiceChannelId ??
    null
  const isFriendsOrDm =
    location.pathname === ROUTES.home || location.pathname === ROUTES.dm
  const isServerView =
    location.pathname === ROUTES.servers || location.pathname.startsWith(`${ROUTES.servers}/`)
  const showVoiceStage = isServerView ? !!activeChannelId : false
  const activeDm = useMemo(
    () => dmChannels.find((channel) => channel.id === activeDmChannelId) ?? null,
    [activeDmChannelId, dmChannels],
  )
  const titleView = isServerView ? 'server' : location.pathname === ROUTES.dm ? 'dm' : location.pathname === ROUTES.home ? 'friends' : 'other'
  const titlePlace = shellPlaceName({ view: titleView, channel: activeChannel, dm: activeDm })
  useEffect(() => {
    document.title = shellDocumentTitle(unreadTotal, titlePlace)
  }, [titlePlace, unreadTotal])
  useEffect(() => () => { document.title = 'Voxpery' }, [])
  const quickSwitcherItems = useMemo<QuickSwitcherItem[]>(() => {
    const serverItems: QuickSwitcherItem[] = servers.map((server) => ({
      id: `server:${server.id}`,
      kind: 'server',
      label: server.name,
      subtitle: t('Jump to server'),
      searchText: `${server.name} ${server.invite_code ?? ''}`,
    }))

    const channelItems: QuickSwitcherItem[] = Object.values(channelsByServerId)
      .flatMap((serverChannels) => serverChannels)
      .map((channel) => channelSwitcherItem(
        channel,
        servers.find((server) => server.id === channel.server_id)?.name ?? t('Server'),
      ))

    const dmItems: QuickSwitcherItem[] = dmChannels.map((channel) => ({
      id: `dm:${channel.id}`,
      kind: 'dm',
      label: channel.peer_username,
      subtitle: t('Direct message'),
      searchText: `${channel.peer_username} direct message dm`,
    }))

    return [...dmItems, ...serverItems, ...channelItems]
  }, [channelsByServerId, dmChannels, servers])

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
    setActiveChannel(channel.id)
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
      <a className="skip-link" href="#app-content">{t('Skip to content')}</a>
      <header
        className={`shell-topbar${IS_DESKTOP_WINDOW ? ' shell-topbar--desktop' : ''}`}
        data-tauri-drag-region={IS_DESKTOP_WINDOW ? 'deep' : undefined}
      >
        <div className="shell-left">
          <button type="button" className="shell-brand" onClick={() => navigate(ROUTES.home)}>
            <img src="/voxpery-logo.svg" alt="" className="shell-brand-logo" width={32} height={32} />
            <span>{t('Voxpery')}</span>
            {appVersionBadge && (
              <span className="shell-brand-release" title={t('Running build {{appVersionBadge}}', { appVersionBadge })}>
                {appVersionBadge}
              </span>
            )}
          </button>
        </div>
        <div className="shell-topbar-center">
          <button
            type="button"
            className="shell-quick-switch-btn"
            onClick={() => setShowQuickSwitcher(true)}
            title={t('Search servers, channels, and direct messages')}
          >
            <Search size={14} />
            <span className="shell-quick-switch-label">{t('Quick Search')}</span>
            <span className="shell-quick-switch-mobile-label">{t('Search')}</span>
            <span className="shell-quick-switch-shortcut">{QUICK_SEARCH_SHORTCUT}</span>
          </button>
        </div>
        <div className="shell-topbar-right">
          <div className="shell-mobile-settings" ref={setCompactSettingsTarget} />
          {IS_DESKTOP_WINDOW && <WindowControls />}
        </div>
      </header>
      <ConnectionBanner />
      <main className="shell-content" id="app-content">
        <Outlet />
      </main>
      {/* Voice call bar — fixed to bottom of chat area, visible in both server and DM views */}
      <div className="callbar-overlay">
        <ActiveCallBar
          selectedVoiceChannelId={selectedVoiceChannelId}
          activeChannelId={showVoiceStage ? activeChannelId : null}
        />
      </div>
      <footer className="support-dock" aria-label={t('Voxpery support')}>
        <ProjectSupportLink />
      </footer>
      {/* User profile bar — stays in left sidebar */}
      <div className="left-bottom-panel">
        {isTauri() && desktopUpdate?.available && (
          <div className="shell-update-dock">
            <button
              type="button"
              className="shell-update-btn shell-update-btn--dock"
              onClick={() => void installDesktopUpdateNow()}
              disabled={installingDesktopUpdate}
              title={t('Install Voxpery {{version}}', { version: desktopUpdate.version })}
            >
              <span className="shell-update-dock-copy">
                <span className="shell-update-dock-title">
                  {installingDesktopUpdate ? desktopUpdateStatus : t('Install {{version}}', { version: desktopUpdate.version })}
                </span>
              </span>
              <ArrowDownToLine size={14} aria-hidden />
            </button>
          </div>
        )}
        {!IS_DESKTOP_WINDOW && <DesktopAppPrompt />}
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

