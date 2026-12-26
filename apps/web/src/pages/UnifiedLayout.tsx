import { t } from '../i18n'
import { useEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../stores/app'
import type { ServerSettingsPlace } from '../components/settings/server/serverSections'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import UnifiedSidebar from '../components/UnifiedSidebar'
import HomePage from './HomePage'
import AppLayout from './AppLayout'
import PeopleHost from '../components/PeopleHost'
import { friendApi } from '../api'
import { getImageProxyGrant } from '../api/imageProxyGrant'
import { refreshImageProxyGrant } from '../api/imageProxyGrantRefresh'
import { ACTIVE_SERVER_STORAGE_KEY } from '../localSessionData'
import { shouldShowPushNotification, showPushNotification } from '../pushNotifications'
import { playMessageNotificationSound, shouldPlayNotificationSound } from '../notificationSound'
import { ROUTES } from '../routes'
import { useToastStore } from '../stores/toast'
import { useOwnershipOffers } from '../hooks/useOwnershipOffers'


function tryGetStoredServerId(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_SERVER_STORAGE_KEY)
  } catch {
    return null
  }
}

const IMAGE_PROXY_GRANT_REFRESH_MS = 60 * 60 * 1000

export default function UnifiedLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, token } = useAuthStore()
  const userId = user?.id ?? null
  const userStatus = user?.status
  const { onReconnect, subscribe } = useSocketStore()
  const {
    activeServerId,
    setActiveServer,
    setShowCreateServer,
    setShowJoinServer,
    setOpenServerSettingsForServerId,
    setOpenServerSettingsForServerTab,
    dmUnread,
    mutedDmChannelIds,
    servers,
    incomingRequestCount,
    setIncomingRequestCount,
    resetIncomingRequestCount,
  } = useAppStore(
    useShallow((s) => ({
      activeServerId: s.activeServerId,
      setActiveServer: s.setActiveServer,
      setShowCreateServer: s.setShowCreateServer,
      setShowJoinServer: s.setShowJoinServer,
      setOpenServerSettingsForServerId: s.setOpenServerSettingsForServerId,
      setOpenServerSettingsForServerTab: s.setOpenServerSettingsForServerTab,
      dmUnread: s.dmUnread,
      mutedDmChannelIds: s.mutedDmChannelIds,
      servers: s.servers,
      incomingRequestCount: s.incomingRequestCount,
      setIncomingRequestCount: s.setIncomingRequestCount,
      resetIncomingRequestCount: s.resetIncomingRequestCount,
    }))
  )

  const ownershipOfferCount = useAppStore((s) => s.ownershipOffers.length)
  useOwnershipOffers()

  const isFriendsOrDm = location.pathname === ROUTES.home || location.pathname === ROUTES.dm
  const isServerView = location.pathname === ROUTES.servers || location.pathname.startsWith(`${ROUTES.servers}/`)

  // Keep the image proxy grant fresh while the app stays open; it changes every two hours. The
  // session snapshot carries none until the account may use the app, so fetch one on arrival.
  useEffect(() => {
    if (!userId) return
    if (!getImageProxyGrant()) void refreshImageProxyGrant(token).catch(() => {})
    const timer = window.setInterval(() => {
      void refreshImageProxyGrant(token).catch(() => {})
    }, IMAGE_PROXY_GRANT_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [userId, token])

  // When on /servers with no active server, set first server (or restore from sessionStorage)
  useEffect(() => {
    if (!isServerView) return
    if (activeServerId) {
      try { sessionStorage.setItem(ACTIVE_SERVER_STORAGE_KEY, activeServerId) } catch { /* ignore */ }
      return
    }
    const restored = tryGetStoredServerId()
    if (restored && servers.some((s) => s.id === restored)) {
      setActiveServer(restored)
      return
    }
    const first = servers.find((s) => s.invite_code === 'voxpery' || s.name === 'Voxpery') ?? servers[0]
    if (first) {
      setActiveServer(first.id)
    }
  }, [isServerView, activeServerId, servers, setActiveServer, navigate])

  const totalDmUnread = useMemo(
    () => Object.entries(dmUnread).reduce((sum, [id, count]) => (mutedDmChannelIds.includes(id) ? sum : sum + count), 0),
    [dmUnread, mutedDmChannelIds]
  )
  const previousIncomingCountRef = useRef(incomingRequestCount)
  const pathnameRef = useRef(location.pathname)
  useEffect(() => {
    pathnameRef.current = location.pathname
  }, [location.pathname])
  const serverDialogTriggerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!userId) {
      resetIncomingRequestCount()
      previousIncomingCountRef.current = 0
      return
    }
    let cancelled = false
    // The first response sets the baseline; only requests that arrive later get an in-app notice.
    let baselineReady = false
    let inFlight: Promise<void> | null = null
    let refreshQueued = false
    let lastRefreshAt = 0
    function refresh(force = false): Promise<void> {
      if (!force && Date.now() - lastRefreshAt < 30_000) return Promise.resolve()
      if (inFlight) {
        if (force) refreshQueued = true
        return inFlight
      }
      inFlight = friendApi.requests(token).then((req) => {
        if (cancelled) return
        lastRefreshAt = Date.now()
        setIncomingRequestCount(req.incoming.length)
        if (req.incoming.length > previousIncomingCountRef.current) {
          if (shouldPlayNotificationSound(userStatus)) {
            playMessageNotificationSound()
          }
          if (shouldShowPushNotification(userStatus)) {
            showPushNotification({
              title: t('New friend request'),
              body: req.incoming.length === 1
                ? t('Someone wants to connect with you on Voxpery.')
                : t('You now have {{count}} incoming friend requests.', { count: req.incoming.length }),
              tag: 'friends:incoming',
            })
          }
          if (baselineReady && userStatus !== 'dnd' && pathnameRef.current !== ROUTES.home) {
            useToastStore.getState().pushToast({
              level: 'info',
              title: t('New friend request'),
              message: req.incoming.length === 1
                ? t('Open Friends to accept or decline it.')
                : t('You have {{count}} friend requests waiting in Friends.', { count: req.incoming.length }),
            })
          }
        }
        baselineReady = true
        previousIncomingCountRef.current = req.incoming.length
      }).catch(() => {
        // Keep the latest count on transient network failures.
      }).finally(() => {
        inFlight = null
        if (refreshQueued && !cancelled) {
          refreshQueued = false
          void refresh(true)
        }
      })
      return inFlight
    }
    void refresh(true)
    const unsubscribeEvents = subscribe((event: unknown) => {
      const message = event as { type?: string; data?: { user_id?: string } }
      if (message.type !== 'FriendUpdate') return
      if (message.data?.user_id && message.data.user_id !== userId) return
      void refresh(true)
    })
    const unsubscribeReconnect = onReconnect(() => {
      void refresh(true)
    })
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      cancelled = true
      unsubscribeEvents()
      unsubscribeReconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [onReconnect, resetIncomingRequestCount, setIncomingRequestCount, subscribe, token, userId, userStatus])

  const handleOpenServerSettings = (id: string, place: ServerSettingsPlace | null = null) => {
    setOpenServerSettingsForServerTab(place)
    setOpenServerSettingsForServerId(id)
    setActiveServer(id)
    navigate(ROUTES.servers)
  }

  return (
    <div className="unified-layout">
      <UnifiedSidebar
        onCreateServer={(trigger) => {
          serverDialogTriggerRef.current = trigger
          setShowCreateServer(true)
        }}
        onJoinServer={(trigger) => {
          serverDialogTriggerRef.current = trigger
          setShowJoinServer(true)
        }}
        onOpenServerSettings={handleOpenServerSettings}
        totalDmUnread={totalDmUnread}
        incomingRequestCount={incomingRequestCount + ownershipOfferCount}
      />
      <div
        className="unified-content unified-content-friends"
        style={{ display: isFriendsOrDm ? undefined : 'none' }}
        aria-hidden={!isFriendsOrDm}
      >
        <HomePage isMessagesView={isFriendsOrDm} />
      </div>
      <div
        className="unified-content unified-content-server"
        style={{ display: isServerView ? undefined : 'none' }}
        aria-hidden={!isServerView}
      >
        <AppLayout skipServerSidebar isViewActive={isServerView} serverDialogTriggerRef={serverDialogTriggerRef} />
      </div>
      <PeopleHost />
    </div>
  )
}
