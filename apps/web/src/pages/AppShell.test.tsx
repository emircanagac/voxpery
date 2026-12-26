import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DmChannel, Friend, User, WsEvent } from '../api'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import AppShell from './AppShell'

const apiMocks = vi.hoisted(() => ({
  createWebSocket: vi.fn(),
  listDmChannels: vi.fn(),
  listFriends: vi.fn(),
  listServers: vi.fn(),
  getMe: vi.fn(),
}))

const pushMocks = vi.hoisted(() => ({
  isAppBackgrounded: vi.fn(() => false),
  shouldShowPushNotification: vi.fn(() => false),
  showPushNotification: vi.fn(),
  // What AppShell registers for clicked notifications; tests call it with the shown target.
  targetHandler: null as ((target: unknown) => void) | null,
}))

vi.mock('../api', () => ({
  serverApi: { list: apiMocks.listServers },
  authApi: { getMe: apiMocks.getMe },
  createWebSocket: apiMocks.createWebSocket,
  dmApi: {
    listChannels: apiMocks.listDmChannels,
    getOrCreateChannel: vi.fn(),
  },
  friendApi: {
    list: apiMocks.listFriends,
  },
}))
// The socket store imports the WebSocket module directly, not the ../api barrel.
vi.mock('../api/websocket', () => ({
  createWebSocket: apiMocks.createWebSocket,
}))

vi.mock('../components/ActiveCallBar', () => ({
  default: () => <div data-testid="active-call-bar" />,
}))

vi.mock('../components/QuickSwitcher', () => ({
  default: () => null,
}))

vi.mock('../components/UserBar', () => ({
  default: () => <div data-testid="user-bar" />,
}))

vi.mock('../notificationSound', () => ({
  playMessageNotificationSound: vi.fn(),
  shouldPlayNotificationSound: vi.fn(() => false),
}))

vi.mock('../pushNotifications', () => ({
  isAppBackgrounded: pushMocks.isAppBackgrounded,
  shouldShowPushNotification: pushMocks.shouldShowPushNotification,
  showPushNotification: pushMocks.showPushNotification,
  setNotificationTargetHandler: (handler: (target: unknown) => void) => {
    pushMocks.targetHandler = handler
    return () => {
      if (pushMocks.targetHandler === handler) pushMocks.targetHandler = null
    }
  },
  listenForNotificationClicks: () => () => {},
}))

vi.mock('../secureStorage', () => ({
  isTauri: vi.fn(() => false),
}))

vi.mock('../updater', () => ({
  checkForUpdates: vi.fn(),
  downloadAndInstallUpdate: vi.fn(),
  getDesktopAppVersion: vi.fn(),
  installUpdateOnQuit: vi.fn(),
  updateProgressLabel: vi.fn(() => 'Downloading…'),
}))

const localUser: User = {
  id: 'user-local',
  username: 'admin',
  email: 'admin@example.test',
  email_verified: true,
  status: 'online',
}

function dmChannel(id: string, peerId = 'friend-1', peerUsername = 'friend'): DmChannel {
  return {
    id,
    peer_id: peerId,
    peer_username: peerUsername,
    peer_avatar_url: null,
    peer_status: 'online',
    last_message_at: null,
    unread_count: 0,
    pinned_at: null,
    is_pinned: false,
  }
}

function friend(id: string, username: string): Friend {
  return {
    id,
    username,
    avatar_url: null,
    status: 'online',
  }
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="shell-child" data-location-state={JSON.stringify(location.state)} />
}

function renderAppShell(initialEntry = '/channels/@me') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/channels/@me" element={<LocationProbe />} />
          <Route path="/social" element={<LocationProbe />} />
          <Route path="/social/dm" element={<LocationProbe />} />
          <Route path="/servers" element={<LocationProbe />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('AppShell social refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()

    apiMocks.createWebSocket.mockReturnValue({
      readyState: WebSocket.CONNECTING,
      send: vi.fn(),
      close: vi.fn(),
      onopen: null,
      onclose: null,
      onmessage: null,
    })
    apiMocks.listDmChannels.mockResolvedValue([dmChannel('dm-1')])
    apiMocks.listFriends.mockResolvedValue([friend('friend-1', 'friend')])
    apiMocks.listServers.mockResolvedValue([])
    apiMocks.getMe.mockResolvedValue(localUser)
    pushMocks.isAppBackgrounded.mockReturnValue(false)
    pushMocks.shouldShowPushNotification.mockReturnValue(false)

    useAuthStore.setState({
      token: 'token',
      user: localUser,
      loggingOut: false,
    })
    useAppStore.getState().resetSessionState()
    useSocketStore.setState({
      socket: null,
      isConnected: false,
      token: null,
      shouldReconnect: false,
      foregroundReconnectAllowed: false,
      listeners: new Set(),
      reconnectListeners: new Set(),
      reconnectAttempt: 0,
      reconnectTimer: null,
      connectionId: 0,
      wasConnectedBefore: false,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('refreshes membership immediately for another session joining and reconciles on reconnect', async () => {
    renderAppShell('/social')
    act(() => useSocketStore.getState().listeners.forEach(listener => listener({ type: 'MemberJoined', data: { user_id: localUser.id } } as unknown as WsEvent)))
    await waitFor(() => expect(apiMocks.listServers).toHaveBeenCalledTimes(1))
    act(() => useSocketStore.getState().reconnectListeners.forEach(listener => listener()))
    await waitFor(() => expect(apiMocks.listServers).toHaveBeenCalledTimes(2))
  })

  it('keeps the channel drawer that opened while the address of the new view was being applied', async () => {
    function OpenDrawerOnArrival() {
      useLayoutEffect(() => useAppStore.getState().setMobileSidebarPanel('channels'), [])
      return <div data-testid="server-view" />
    }
    render(
      <MemoryRouter initialEntries={['/social']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/social" element={<Link to="/servers">Open server</Link>} />
            <Route path="/servers" element={<OpenDrawerOnArrival />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('link', { name: 'Open server' }))
    await screen.findByTestId('server-view')
    expect(useAppStore.getState().mobileSidebarPanel).toBe('channels')
  })

  it('closes a drawer that does not belong to the new view', async () => {
    render(
      <MemoryRouter initialEntries={['/social']}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/social" element={<Link to="/servers">Open server</Link>} />
            <Route path="/servers" element={<div data-testid="server-view" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    act(() => useAppStore.getState().setMobileSidebarPanel('social'))
    fireEvent.click(screen.getByRole('link', { name: 'Open server' }))
    await screen.findByTestId('server-view')
    await waitFor(() => expect(useAppStore.getState().mobileSidebarPanel).toBe('none'))
  })

  it('updates the current profile from another session without losing private account fields', () => {
    renderAppShell()
    act(() => useSocketStore.getState().listeners.forEach(listener => listener({
      type: 'UserUpdated', data: { user: { id: localUser.id, username: 'renamed', avatar_url: '/new.png', banner_url: null, status: 'online', status_message: null } },
    })))
    expect(useAuthStore.getState().user).toMatchObject({ username: 'renamed', avatar_url: '/new.png', email: localUser.email })
  })

  it.each(['/social', '/social/dm', '/servers'])('shows the desktop app and project support in the footer on %s', (path) => {
    renderAppShell(path)
    const footer = screen.getByRole('contentinfo', { name: 'Voxpery support' })
    const links = footer.querySelectorAll('a')
    expect([...links].map((link) => link.textContent)).toEqual(['Download desktop app', 'Support Voxpery'])
    expect(links[1].getAttribute('href')).toBe('https://github.com/sponsors/emircanagac')
    expect(screen.queryByText('Share feedback on GitHub')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Report a bug' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Request a feature' })).toBeNull()
  })

  it('retries long-lost WebSocket connectivity at once on visible return and removes lifecycle listeners on teardown', () => {
    let visibility: DocumentVisibilityState = 'hidden'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    const view = renderAppShell()
    const socket = useSocketStore.getState().socket!
    act(() => {
      useSocketStore.setState({ reconnectAttempt: 8 })
      socket.onclose?.(new CloseEvent('close', { code: 1006 }))
    })
    // Reconnecting never gives up; a hidden tab just waits for its next timed retry.
    expect(useSocketStore.getState().shouldReconnect).toBe(true)
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(apiMocks.createWebSocket).toHaveBeenCalledTimes(1)
    visibility = 'visible'
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(apiMocks.createWebSocket).toHaveBeenCalledTimes(2)
    view.unmount()
    useSocketStore.setState({ socket: null })
    act(() => window.dispatchEvent(new Event('online')))
    expect(apiMocks.createWebSocket).toHaveBeenCalledTimes(2)
  })

  it('leaves joining to the device that joined but mirrors a departure from any device', () => {
    renderAppShell()
    const emit = (channelId: string | null) => act(() => {
      useSocketStore.getState().listeners.forEach((listener) => {
        listener({
          type: 'VoiceStateUpdate',
          data: { user_id: localUser.id, channel_id: channelId, server_id: null, channel_active_since_ms: null },
        })
      })
    })

    // The account joined voice on another tab or device: this one is not connected.
    emit('voice-1')
    expect(useAppStore.getState().voiceStates[localUser.id]).toBe('voice-1')
    expect(useAppStore.getState().joinedVoiceChannelId).toBeNull()

    act(() => useAppStore.getState().setJoinedVoiceChannelId('voice-1'))
    emit(null)
    expect(useAppStore.getState().joinedVoiceChannelId).toBeNull()
  })

  it('keeps social data fresh from events and reconnects instead of aggressive polling', async () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval')

    renderAppShell()

    await waitFor(() => {
      expect(apiMocks.listDmChannels).toHaveBeenCalledTimes(1)
      expect(apiMocks.listFriends).toHaveBeenCalledTimes(1)
    })
    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 5 * 60_000)
    expect(setIntervalSpy).not.toHaveBeenCalledWith(expect.any(Function), 6_000)
    expect(useAppStore.getState().socialDataReady).toBe(true)

    act(() => {
      useSocketStore.getState().listeners.forEach((listener) => {
        listener({ type: 'FriendUpdate', data: { user_id: 'other-user' } })
      })
    })

    expect(apiMocks.listDmChannels).toHaveBeenCalledTimes(1)

    act(() => {
      useSocketStore.getState().listeners.forEach((listener) => {
        listener({ type: 'FriendUpdate', data: { user_id: localUser.id } })
      })
    })

    await waitFor(() => {
      expect(apiMocks.listDmChannels).toHaveBeenCalledTimes(2)
      expect(apiMocks.listFriends).toHaveBeenCalledTimes(2)
    })

    act(() => {
      useSocketStore.getState().reconnectListeners.forEach((listener) => listener())
    })

    await waitFor(() => {
      expect(apiMocks.listDmChannels).toHaveBeenCalledTimes(3)
      expect(apiMocks.listFriends).toHaveBeenCalledTimes(3)
    })
  })

  it('keeps a background DM unread until its notification target is opened', async () => {
    const channel = dmChannel('dm-1')
    sessionStorage.setItem('voxpery-social-view', 'dm')
    useAppStore.setState({
      activeDmChannelId: channel.id,
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      dmUnread: { [channel.id]: 0 },
      socialDataReady: true,
    })
    pushMocks.isAppBackgrounded.mockReturnValue(true)
    pushMocks.shouldShowPushNotification.mockReturnValue(true)

    renderAppShell('/social/dm')

    await waitFor(() => {
      expect(apiMocks.listDmChannels).toHaveBeenCalled()
      expect(useAppStore.getState().socialDataReady).toBe(true)
    })

    act(() => {
      useSocketStore.getState().listeners.forEach((listener) => {
        listener({
          type: 'NewMessage',
          data: {
            channel_id: channel.id,
            channel_type: 'dm',
            message: {
              id: 'message-notification',
              content: 'hello',
              created_at: '2026-08-14T12:00:00.000Z',
              author: { user_id: 'friend-1', username: 'friend' },
            },
          },
        } as unknown as WsEvent)
      })
    })

    await waitFor(() => {
      expect(pushMocks.showPushNotification).toHaveBeenCalledTimes(1)
      expect(useAppStore.getState().dmUnread[channel.id]).toBe(1)
    })

    const notification = pushMocks.showPushNotification.mock.calls[0]?.[0] as { target?: unknown }
    expect(notification.target).toEqual({ kind: 'dm', channelId: channel.id, messageId: 'message-notification' })
    act(() => pushMocks.targetHandler?.(notification.target))

    await waitFor(() => {
      expect(screen.getByTestId('shell-child')).toHaveAttribute(
        'data-location-state',
        JSON.stringify({
          dmNotificationAnchor: {
            channelId: channel.id,
            messageId: 'message-notification',
            notificationId: 'message-notification',
          },
        }),
      )
    })
    expect(useAppStore.getState().dmUnread[channel.id]).toBe(1)
  })

  it('asks for the unread counts again when an unread message is deleted', async () => {
    const channel = { ...dmChannel('dm-1'), unread_count: 1 }
    apiMocks.listDmChannels.mockResolvedValue([channel])
    renderAppShell('/social')
    await waitFor(() => expect(useAppStore.getState().dmUnread[channel.id]).toBe(1))
    const loads = apiMocks.listDmChannels.mock.calls.length
    const emit = (channelId: string) => act(() => {
      useSocketStore.getState().listeners.forEach((listener) => {
        listener({ type: 'MessageDeleted', data: { channel_id: channelId, message_id: 'm1' } })
      })
    })

    emit('read-channel')
    apiMocks.listDmChannels.mockResolvedValue([dmChannel('dm-1')])
    emit(channel.id)
    emit(channel.id)
    await waitFor(() => expect(useAppStore.getState().dmUnread[channel.id] ?? 0).toBe(0), { timeout: 2000 })
    expect(apiMocks.listDmChannels).toHaveBeenCalledTimes(loads + 1)
  })
})
