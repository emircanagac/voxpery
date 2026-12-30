import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DmChannel, Friend, WsEvent } from '../api'
import { ROUTES } from '../routes'
import { useAppStore } from '../stores/app'
import { usePeopleStore } from '../stores/people'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import { useToastStore } from '../stores/toast'
import { clearDmMessageCacheForTests, setCachedDmMessages } from '../dmMessageCache'
import {
  flushMessageDrafts,
  resetMessageDraftCacheForTests,
  saveMessageDraft,
} from '../messageDrafts'
import PeopleHost from '../components/PeopleHost'
import HomePage from './HomePage'

const apiMocks = vi.hoisted(() => ({
  listServers: vi.fn(),
  joinServer: vi.fn(),
  listFriends: vi.fn(),
  listFriendRequests: vi.fn(),
  sendFriendRequest: vi.fn(),
  acceptFriendRequest: vi.fn(),
  rejectFriendRequest: vi.fn(),
  removeFriend: vi.fn(),
  listDmChannels: vi.fn(),
  getOrCreateDmChannel: vi.fn(),
  hideDmChannel: vi.fn(),
  updateDmChannelPreferences: vi.fn(),
  listDmMessages: vi.fn(),
  markDmRead: vi.fn(),
  listDmPins: vi.fn(),
  createWebSocket: vi.fn(),
}))

vi.mock('../api', () => ({
  attachmentApi: {},
  authApi: {
    getMe: vi.fn(),
    logout: vi.fn(),
  },
  createWebSocket: apiMocks.createWebSocket,
  dmApi: {
    listChannels: apiMocks.listDmChannels,
    getOrCreateChannel: apiMocks.getOrCreateDmChannel,
    hideChannel: apiMocks.hideDmChannel,
    updateChannelPreferences: apiMocks.updateDmChannelPreferences,
    listMessages: apiMocks.listDmMessages,
    markRead: apiMocks.markDmRead,
    listPins: apiMocks.listDmPins,
    searchMessages: vi.fn(),
    sendMessage: vi.fn(),
    pinMessage: vi.fn(),
    unpinMessage: vi.fn(),
    addReaction: vi.fn(),
    removeReaction: vi.fn(),
    editMessage: vi.fn(),
    deleteMessage: vi.fn(),
  },
  friendApi: {
    list: apiMocks.listFriends,
    requests: apiMocks.listFriendRequests,
    sendRequest: apiMocks.sendFriendRequest,
    acceptRequest: apiMocks.acceptFriendRequest,
    rejectRequest: apiMocks.rejectFriendRequest,
    remove: apiMocks.removeFriend,
  },
  isAuthError: vi.fn(() => false),
  resolveAvatarUrl: (url: string | null) => url,
  serverApi: {
    list: apiMocks.listServers,
    join: apiMocks.joinServer,
  },
}))

vi.mock('../components/ChatArea', () => ({
  default: ({
    loading,
    messages,
    messageInput,
    jumpToMessageId,
    onJumpToMessageHandled,
    hasMoreOlder,
    loadingOlder,
    onLoadOlder,
  }: {
    loading?: boolean
    messages: unknown[]
    messageInput: string
    jumpToMessageId?: string | null
    onJumpToMessageHandled?: () => void
    hasMoreOlder?: boolean
    loadingOlder?: boolean
    onLoadOlder?: () => void
  }) => (
    <div
      data-testid="dm-chat"
      data-loading={String(!!loading)}
      data-message-count={String(messages.length)}
      data-message-contents={(messages as { content?: string }[]).map((message) => message.content ?? '').join('|')}
      data-message-input={messageInput}
      data-jump-message-id={jumpToMessageId ?? ''}
    >
      DM chat
      {hasMoreOlder && <button disabled={loadingOlder} onClick={onLoadOlder}>Load older</button>}
      {jumpToMessageId ? (
        <button type="button" onClick={onJumpToMessageHandled}>Complete notification jump</button>
      ) : null}
    </div>
  ),
}))

const backgroundMocks = vi.hoisted(() => ({
  isAppBackgrounded: vi.fn(() => false),
}))

vi.mock('../pushNotifications', () => ({
  isAppBackgrounded: backgroundMocks.isAppBackgrounded,
}))

function friend(id: string, username: string, status: string): Friend {
  return {
    id,
    username,
    avatar_url: null,
    status,
  }
}

function dmChannel(id: string, peerId = 'friend-cilo', peerUsername = 'cilo'): DmChannel {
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

function dmMessage(id: string, channelId: string) {
  return {
    id,
    channel_id: channelId,
    content: 'Cached history',
    created_at: '2026-06-21T12:00:00.000Z',
    author: {
      user_id: 'friend-cilo',
      username: 'cilo',
    },
  }
}

const PEER_ID = '7b0c1a52-0f3e-4d0c-9a51-3c7f5d1e2a90'

function renderHomePage(initialEntry: InitialEntry = ROUTES.home) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path={ROUTES.home} element={<HomePage />} />
        <Route path={ROUTES.dm} element={<HomePage />} />
      </Routes>
      <PeopleHost />
    </MemoryRouter>,
  )
}

describe('HomePage friends list', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    usePeopleStore.setState({ menu: null, profile: null })
    clearDmMessageCacheForTests()
    resetMessageDraftCacheForTests()
    localStorage.clear()
    sessionStorage.clear()
    window.scrollTo = vi.fn()

    useAuthStore.setState({
      token: null,
      user: {
        id: 'user-1',
        username: 'admin',
        email: 'admin@example.test',
        email_verified: true,
        status: 'online',
        dm_privacy: 'friends',
      },
      loggingOut: false,
    })
    useAppStore.getState().resetSessionState()
    useToastStore.setState({ toasts: [] })
    useSocketStore.setState({
      socket: null,
      isConnected: false,
      listeners: new Set(),
      reconnectListeners: new Set(),
    })

    apiMocks.listServers.mockResolvedValue([])
    apiMocks.listFriends.mockResolvedValue([friend('friend-cilo', 'cilo', 'dnd')])
    apiMocks.listFriendRequests.mockResolvedValue({ incoming: [], outgoing: [] })
    apiMocks.listDmChannels.mockResolvedValue([])
    apiMocks.listDmMessages.mockResolvedValue([])
    apiMocks.markDmRead.mockResolvedValue(undefined)
    apiMocks.listDmPins.mockResolvedValue([])
    apiMocks.hideDmChannel.mockResolvedValue(undefined)
    apiMocks.updateDmChannelPreferences.mockResolvedValue({ pinned: true })
    backgroundMocks.isAppBackgrounded.mockReturnValue(false)
  })

  it('separates pending requests from the Add friend form without a duplicate header action', async () => {
    apiMocks.listFriendRequests.mockResolvedValue({ incoming: [{ id: 'in', requester_username: 'Alice', requester_id: 'alice' }], outgoing: [] })
    const { container } = renderHomePage()
    const pending = await screen.findByRole('button', { name: 'Requests, 1 waiting for you' })
    expect(container.querySelector('.friends-page-header button')).toBeNull()
    fireEvent.click(pending)
    expect(pending).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Accept friend request from Alice' })).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Friend username' })).toBeNull()
    const add = screen.getByRole('button', { name: 'Add friend' })
    fireEvent.click(add)
    expect(add).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('textbox', { name: 'Friend username' })).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Accept friend request from Alice' })).toBeNull()
  })

  it('filters friends locally, keeps the query between filters, and clears with Escape', async () => {
    apiMocks.listFriends.mockResolvedValue([friend('a', 'Alice', 'online'), friend('b', 'AliceOffline', 'offline')])
    renderHomePage()
    await screen.findByRole('button', { name: 'Message Alice' })
    const search = screen.getByRole('searchbox', { name: 'Search friends' })
    fireEvent.change(search, { target: { value: ' ALICE ' } })
    expect(screen.queryByRole('button', { name: 'Message AliceOffline' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(search).toHaveValue(' ALICE ')
    expect(screen.getByRole('button', { name: 'Message AliceOffline' })).toBeVisible()
    fireEvent.change(search, { target: { value: 'missing' } })
    expect(screen.getByRole('heading', { name: 'No matching friends' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Clear friends search' }))
    expect(search).toHaveValue('')
    expect(search).toHaveFocus()
    fireEvent.change(search, { target: { value: 'missing' } })
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(search).toHaveValue('')
    expect(apiMocks.listFriends).toHaveBeenCalledTimes(1)
  })

  it('never submits blank or whitespace-only usernames and disables the empty button', async () => {
    renderHomePage()
    fireEvent.click(screen.getByRole('button', { name: 'Add friend' }))
    const input = screen.getByRole('textbox', { name: 'Friend username' })
    const send = screen.getByRole('button', { name: 'Send Request' })
    expect(send).toBeDisabled()
    fireEvent.click(send)
    fireEvent.submit(input.closest('form')!)
    fireEvent.change(input, { target: { value: '   ' } })
    expect(send).toBeDisabled()
    fireEvent.submit(input.closest('form')!)
    expect(apiMocks.sendFriendRequest).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: 'alice' } })
    expect(send).toBeEnabled()
    fireEvent.change(input, { target: { value: '' } })
    expect(send).toBeDisabled()
  })

  it('focuses Add friend and prevents duplicate submits until the request settles', async () => {
    let finish!: () => void
    apiMocks.sendFriendRequest.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    renderHomePage()
    await screen.findByRole('button', { name: 'Message cilo' })
    fireEvent.click(screen.getByRole('button', { name: 'Add friend' }))
    const input = screen.getByRole('textbox', { name: 'Friend username' })
    expect(input).toHaveFocus()
    fireEvent.change(input, { target: { value: '  alice  ' } })
    fireEvent.submit(input.closest('form')!)
    fireEvent.submit(input.closest('form')!)
    expect(apiMocks.sendFriendRequest).toHaveBeenCalledExactlyOnceWith('alice', null)
    expect(input).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Sending...' })).toBeDisabled()
    await act(async () => finish())
    await screen.findByText('Friend request sent.')
    expect(input).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Add friend' }))
    expect(input).toHaveFocus()
  })

  it('restores the request controls after a failed send and allows retry', async () => {
    apiMocks.sendFriendRequest.mockRejectedValueOnce(new Error('User not found')).mockResolvedValueOnce(undefined)
    renderHomePage()
    fireEvent.click(screen.getByRole('button', { name: 'Add friend' }))
    const input = screen.getByRole('textbox', { name: 'Friend username' })
    fireEvent.change(input, { target: { value: 'alice' } })
    fireEvent.submit(input.closest('form')!)
    await screen.findByText('User not found')
    expect(input).toHaveValue('alice')
    expect(screen.getByRole('button', { name: 'Send Request' })).toBeEnabled()
    fireEvent.submit(input.closest('form')!)
    await screen.findByText('Friend request sent.')
    expect(apiMocks.sendFriendRequest).toHaveBeenCalledTimes(2)
    // Nothing goes out while a request already waits, and the form says so.
    apiMocks.sendFriendRequest.mockResolvedValueOnce({ status: 'already_received' })
    fireEvent.change(input, { target: { value: 'alice' } })
    fireEvent.submit(input.closest('form')!)
    await screen.findByText('alice already sent you a request. Accept it under Requests.')
    expect(screen.queryByText('Friend request sent.')).not.toBeInTheDocument()
  })

  it.each([
    ['accept', 'Accept friend request from Alice', 'Could not accept request', apiMocks.acceptFriendRequest],
    ['reject', 'Decline friend request from Alice', 'Could not reject request', apiMocks.rejectFriendRequest],
    ['cancel', 'Cancel request to Bob', 'Could not cancel request', apiMocks.rejectFriendRequest],
  ])('says why a request could not be answered, keeps its row and sends it once (%s)', async (_action, name, title, request) => {
    let fail!: (error: Error) => void
    request.mockReset()
    request.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { fail = reject }))
    apiMocks.listFriendRequests.mockResolvedValue({
      incoming: [{ id: 'in', requester_username: 'Alice', requester_id: 'alice' }],
      outgoing: [{ id: 'out', receiver_username: 'Bob', receiver_id: 'bob' }],
    })
    renderHomePage()
    fireEvent.click(await screen.findByRole('button', { name: 'Requests, 1 waiting for you' }))
    const button = screen.getByRole('button', { name })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(button).toBeDisabled()
    expect(request).toHaveBeenCalledTimes(1)
    await act(async () => fail(new Error('Server is busy')))
    expect(useToastStore.getState().toasts).toEqual([expect.objectContaining({ level: 'error', title, message: 'Server is busy' })])
    expect(screen.getByRole('button', { name })).toBeEnabled()
  })

  it('opens a DM from the visible message icon', async () => {
    apiMocks.getOrCreateDmChannel.mockResolvedValue(dmChannel('dm-cilo'))
    renderHomePage()
    const icon = await screen.findByTitle('Send a message to cilo')
    expect(icon).toHaveAttribute('tabindex', '-1')
    fireEvent.click(icon)
    await waitFor(() => expect(useAppStore.getState().activeDmChannelId).toBe('dm-cilo'))
    expect(apiMocks.getOrCreateDmChannel).toHaveBeenCalledExactlyOnceWith('friend-cilo', null)
  })

  it('opens a DM when a friend row is selected', async () => {
    apiMocks.getOrCreateDmChannel.mockResolvedValue(dmChannel('dm-cilo'))

    renderHomePage()

    fireEvent.click(await screen.findByRole('button', { name: 'Message cilo' }))

    await waitFor(() => {
      expect(apiMocks.getOrCreateDmChannel).toHaveBeenCalledWith('friend-cilo', null)
      expect(useAppStore.getState().activeDmChannelId).toBe('dm-cilo')
    })
    expect(useAppStore.getState().dmChannels[0]?.id).toBe('dm-cilo')
    expect(screen.getByTestId('dm-chat')).not.toBeNull()
  })

  it('restores the current user draft when a DM is opened', async () => {
    apiMocks.getOrCreateDmChannel.mockResolvedValue(dmChannel('dm-cilo'))
    saveMessageDraft('user-1', 'dm', 'dm-cilo', 'remember this locally')
    flushMessageDrafts()
    resetMessageDraftCacheForTests()

    renderHomePage()
    fireEvent.click(await screen.findByRole('button', { name: 'Message cilo' }))

    await waitFor(() => {
      expect(screen.getByTestId('dm-chat').getAttribute('data-message-input')).toBe('remember this locally')
    })
  })

  it('opens the friend context menu from the more-actions button', async () => {
    renderHomePage()

    fireEvent.click(await screen.findByRole('button', { name: 'More actions for cilo' }))

    const menu = screen.getByRole('menu', { name: 'Actions for cilo' })
    expect(menu).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Message' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Remove friend…' })).toBeVisible()
  })

  it('opens a friend profile from the viewport-clamped Social context menu', async () => {
    renderHomePage()

    const friendRow = (await screen.findByRole('button', { name: 'Message cilo' })).closest('.home-member-row')
    expect(friendRow).not.toBeNull()
    fireEvent.contextMenu(friendRow!, { clientX: window.innerWidth + 200, clientY: window.innerHeight + 200 })

    const menu = screen.getByRole('menu', { name: 'Actions for cilo' })
    expect(menu).toBeVisible()
    expect(Number.parseInt(menu.style.left, 10)).toBeLessThan(window.innerWidth)
    expect(Number.parseInt(menu.style.top, 10)).toBeLessThan(window.innerHeight)

    fireEvent.click(screen.getByRole('menuitem', { name: 'Profile' }))
    expect(screen.getByRole('dialog', { name: 'cilo' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Message' })).toBeVisible()
  })

  it('shows a toast when opening a DM fails', async () => {
    apiMocks.getOrCreateDmChannel.mockRejectedValue(new Error('Could not create DM'))

    renderHomePage()

    fireEvent.click(await screen.findByRole('button', { name: 'Message cilo' }))

    await waitFor(() => {
      expect(useToastStore.getState().toasts[0]).toMatchObject({
        level: 'error',
        title: 'DM failed',
        message: 'Could not create DM',
      })
    })
  })

  it('shows a new conversation as loading and keeps it when the list read before it arrives later', async () => {
    let finishOpen!: (channel: DmChannel) => void
    let finishRequests!: (requests: { incoming: []; outgoing: [] }) => void
    apiMocks.getOrCreateDmChannel.mockReturnValue(new Promise((resolve) => { finishOpen = resolve }))
    apiMocks.listFriendRequests.mockReturnValueOnce(new Promise((resolve) => { finishRequests = resolve }))
    apiMocks.listDmChannels.mockResolvedValueOnce([]).mockResolvedValue([dmChannel('dm-cilo', PEER_ID)])
    useAppStore.setState({ socialDataReady: true })

    const { container } = renderHomePage({ pathname: ROUTES.dm, state: { openDmUserId: PEER_ID } })
    expect(container.querySelector('.chat-area[aria-hidden="true"]')).not.toBeNull()
    expect(screen.queryByText('Start a conversation')).toBeNull()

    await act(async () => finishOpen(dmChannel('dm-cilo', PEER_ID)))
    expect(await screen.findByTestId('dm-chat')).toBeInTheDocument()
    await act(async () => finishRequests({ incoming: [], outgoing: [] }))
    await waitFor(() => expect(apiMocks.listDmChannels).toHaveBeenCalledTimes(2))
    expect(useAppStore.getState().dmChannels.map((channel) => channel.id)).toEqual(['dm-cilo'])
    expect(screen.getByTestId('dm-chat')).toBeInTheDocument()
  })

  it('hides a DM conversation from the sidebar', async () => {
    const channel = dmChannel('dm-cilo')
    apiMocks.listDmChannels.mockResolvedValue([channel])

    renderHomePage()

    fireEvent.click(await screen.findByRole('button', { name: 'Hide DM with cilo' }))

    await waitFor(() => {
      expect(apiMocks.hideDmChannel).toHaveBeenCalledWith(channel.id, null)
      expect(useAppStore.getState().dmChannels).toEqual([])
      expect(useAppStore.getState().dmChannelIds).toEqual([])
    })
    expect(screen.queryByRole('button', { name: 'Hide DM with cilo' })).toBeNull()
  })

  it('pins and unpins a DM using the persisted channel preference endpoint', async () => {
    const older = { ...dmChannel('dm-older', 'friend-older', 'older'), last_message_at: '2026-01-01T00:00:00.000Z' }
    const recent = { ...dmChannel('dm-recent', 'friend-recent', 'recent'), last_message_at: '2026-02-01T00:00:00.000Z' }
    apiMocks.listDmChannels.mockResolvedValue([recent, older])

    renderHomePage()

    const olderDmRow = (await screen.findByRole('button', { name: 'Open DM with older' })).closest('.social-dm-item')
    expect(olderDmRow).not.toBeNull()
    fireEvent.contextMenu(olderDmRow!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin conversation' }))

    await waitFor(() => {
      expect(apiMocks.updateDmChannelPreferences).toHaveBeenCalledWith(older.id, true, null)
      expect(useAppStore.getState().dmChannels[0]).toMatchObject({ id: older.id, is_pinned: true })
    })

    apiMocks.updateDmChannelPreferences.mockResolvedValue({ pinned: false })
    const pinnedDmRow = screen.getByRole('button', { name: 'Open DM with older' }).closest('.social-dm-item')
    expect(pinnedDmRow).not.toBeNull()
    fireEvent.contextMenu(pinnedDmRow!)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Unpin conversation' }))

    await waitFor(() => {
      expect(apiMocks.updateDmChannelPreferences).toHaveBeenLastCalledWith(older.id, false, null)
      expect(useAppStore.getState().dmChannels.map((channel) => channel.id)).toEqual([recent.id, older.id])
    })
  })

  it('keeps the DM context menu compact and removes the redundant open action', async () => {
    const channel = dmChannel('dm-cilo')
    apiMocks.listDmChannels.mockResolvedValue([channel])

    renderHomePage()

    const dmOpenButton = (await screen.findAllByRole('button', { name: 'Open DM with cilo' }))
      .find((button) => button.classList.contains('social-dm-open'))
    const dmRow = dmOpenButton?.closest('.social-dm-item')
    expect(dmRow).not.toBeNull()
    fireEvent.contextMenu(dmRow!)

    expect(screen.getByRole('menuitem', { name: 'View profile' })).toHaveFocus()
    expect(screen.queryByRole('menuitem', { name: 'Open direct message' })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Pin conversation' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Remove friend…' })).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Close conversation' })).toBeVisible()
  })

  it('shows cached social data without waiting for the server list refresh', async () => {
    const cachedFriend = friend('friend-cached', 'cachedfriend', 'online')
    const cachedDm = dmChannel('dm-cached', cachedFriend.id, cachedFriend.username)
    apiMocks.listServers.mockReturnValue(new Promise(() => {}))
    apiMocks.listFriends.mockResolvedValue([cachedFriend])
    apiMocks.listDmChannels.mockResolvedValue([cachedDm])
    useAppStore.setState({
      friends: [cachedFriend],
      dmChannels: [cachedDm],
      dmChannelIds: [cachedDm.id],
      socialDataReady: true,
    })

    renderHomePage()

    expect(screen.getByRole('button', { name: 'Message cachedfriend' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide DM with cachedfriend' })).toBeInTheDocument()
    expect(screen.queryByText('Start your social graph')).toBeNull()
    await waitFor(() => {
      expect(apiMocks.listFriends).toHaveBeenCalled()
      expect(apiMocks.listDmChannels).toHaveBeenCalled()
    })
  })

  it('refreshes the active DM when returning from another app area', async () => {
    const channel = dmChannel('dm-cilo')
    sessionStorage.setItem('voxpery-social-view', 'dm')
    useAppStore.setState({
      activeDmChannelId: channel.id,
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      dmUnread: { [channel.id]: 1 },
    })
    apiMocks.listDmMessages.mockResolvedValue([])

    renderHomePage()

    await waitFor(() => {
      expect(apiMocks.listDmMessages).toHaveBeenCalledWith(channel.id, null)
      expect(useAppStore.getState().dmUnread[channel.id]).toBe(0)
    })
  })

  it('shows a stable loading state until an uncached DM history is ready', async () => {
    const channel = dmChannel('dm-cilo')
    let resolveMessages!: (messages: ReturnType<typeof dmMessage>[]) => void
    const pendingMessages = new Promise<ReturnType<typeof dmMessage>[]>((resolve) => {
      resolveMessages = resolve
    })
    sessionStorage.setItem('voxpery-social-view', 'dm')
    useAppStore.setState({
      activeDmChannelId: channel.id,
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      socialDataReady: true,
    })
    apiMocks.listDmChannels.mockResolvedValue([channel])
    apiMocks.listDmMessages.mockReturnValue(pendingMessages)

    renderHomePage()

    const chat = await screen.findByTestId('dm-chat')
    expect(chat).toHaveAttribute('data-loading', 'true')
    expect(chat).toHaveAttribute('data-message-count', '0')

    await act(async () => {
      resolveMessages([dmMessage('message-1', channel.id)])
      await pendingMessages
    })

    await waitFor(() => {
      expect(chat).toHaveAttribute('data-loading', 'false')
      expect(chat).toHaveAttribute('data-message-count', '1')
    })
  })

  it('waits for refreshed notification history and visible anchor before clearing unread', async () => {
    const channel = dmChannel('dm-cilo')
    const cached = dmMessage('message-cached', channel.id)
    const target = dmMessage('message-notification', channel.id)
    let resolveMessages!: (messages: ReturnType<typeof dmMessage>[]) => void
    const pendingMessages = new Promise<ReturnType<typeof dmMessage>[]>((resolve) => {
      resolveMessages = resolve
    })
    setCachedDmMessages('user-1', channel.id, [cached])
    useAppStore.setState({
      activeDmChannelId: channel.id,
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      dmUnread: { [channel.id]: 2 },
      socialDataReady: true,
    })
    apiMocks.listDmChannels.mockResolvedValue([channel])
    apiMocks.listDmMessages.mockReturnValue(pendingMessages)

    renderHomePage({
      pathname: ROUTES.dm,
      state: {
        dmNotificationAnchor: {
          channelId: channel.id,
          messageId: target.id,
          notificationId: target.id,
        },
      },
    })

    const chat = await screen.findByTestId('dm-chat')
    expect(chat).toHaveAttribute('data-message-count', '1')
    expect(chat).toHaveAttribute('data-loading', 'true')
    expect(chat).toHaveAttribute('data-jump-message-id', '')
    expect(useAppStore.getState().dmUnread[channel.id]).toBe(2)
    expect(apiMocks.markDmRead).not.toHaveBeenCalled()

    await act(async () => {
      resolveMessages([cached, target])
      await pendingMessages
    })

    await waitFor(() => {
      expect(chat).toHaveAttribute('data-jump-message-id', target.id)
    })
    expect(useAppStore.getState().dmUnread[channel.id]).toBe(2)

    fireEvent.click(screen.getByRole('button', { name: 'Complete notification jump' }))

    await waitFor(() => {
      expect(useAppStore.getState().dmUnread[channel.id]).toBe(0)
      expect(apiMocks.markDmRead).toHaveBeenCalledWith(channel.id, null)
    })
  })

  it('falls back to the refreshed latest message when a notification target is unavailable', async () => {
    const channel = dmChannel('dm-cilo')
    const latest = dmMessage('message-latest', channel.id)
    useAppStore.setState({
      activeDmChannelId: channel.id,
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      dmUnread: { [channel.id]: 1 },
      socialDataReady: true,
    })
    apiMocks.listDmChannels.mockResolvedValue([channel])
    apiMocks.listDmMessages.mockResolvedValue([latest])

    renderHomePage({
      pathname: ROUTES.dm,
      state: {
        dmNotificationAnchor: {
          channelId: channel.id,
          messageId: 'message-missing',
          notificationId: 'message-missing',
        },
      },
    })

    await waitFor(() => {
      expect(screen.getByTestId('dm-chat')).toHaveAttribute('data-jump-message-id', latest.id)
    })
    expect(useAppStore.getState().dmUnread[channel.id]).toBe(1)
  })

  it('does not mark the active DM read while the app is backgrounded', async () => {
    const channel = dmChannel('dm-cilo')
    sessionStorage.setItem('voxpery-social-view', 'dm')
    useAppStore.setState({
      activeDmChannelId: channel.id,
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      socialDataReady: true,
    })
    apiMocks.listDmChannels.mockResolvedValue([channel])
    apiMocks.listDmMessages.mockResolvedValue([])
    backgroundMocks.isAppBackgrounded.mockReturnValue(true)

    renderHomePage(ROUTES.dm)
    await waitFor(() => expect(apiMocks.listDmMessages).toHaveBeenCalledWith(channel.id, null))
    useAppStore.setState({ dmUnread: { [channel.id]: 1 } })

    act(() => {
      useSocketStore.getState().listeners.forEach((listener) => {
        listener({
          type: 'NewMessage',
          data: {
            channel_id: channel.id,
            message: dmMessage('message-background', channel.id),
          },
        } as unknown as WsEvent)
      })
    })

    expect(useAppStore.getState().dmUnread[channel.id]).toBe(1)
    expect(apiMocks.markDmRead).not.toHaveBeenCalled()
  })

  it('applies edits and deletions from other sessions to the open DM', async () => {
    const channel = dmChannel('dm-cilo')
    sessionStorage.setItem('voxpery-social-view', 'dm')
    useAppStore.setState({
      activeDmChannelId: channel.id,
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      socialDataReady: true,
    })
    apiMocks.listDmChannels.mockResolvedValue([channel])
    apiMocks.listDmMessages.mockResolvedValue([
      { ...dmMessage('message-kept', channel.id), content: 'Original text' },
      { ...dmMessage('message-removed', channel.id), content: 'Soon removed' },
    ])

    renderHomePage(ROUTES.dm)
    const chat = await screen.findByTestId('dm-chat')
    await waitFor(() => expect(chat).toHaveAttribute('data-message-contents', 'Original text|Soon removed'))

    const emit = (event: unknown) => act(() => {
      useSocketStore.getState().listeners.forEach((listener) => listener(event as WsEvent))
    })
    emit({
      type: 'MessageUpdated',
      data: {
        channel_id: channel.id,
        message: { ...dmMessage('message-kept', channel.id), content: 'Edited text' },
      },
    })
    emit({ type: 'MessageDeleted', data: { channel_id: channel.id, message_id: 'message-removed' } })

    expect(chat).toHaveAttribute('data-message-contents', 'Edited text')
  })

  it('loads older DM pages using the oldest message and stops at the end', async () => {
    const channel = dmChannel('dm-history')
    sessionStorage.setItem('voxpery-social-view', 'dm')
    apiMocks.listDmChannels.mockResolvedValue([channel])
    useAppStore.setState({ activeDmChannelId: channel.id, dmChannels: [channel], dmChannelIds: [channel.id], socialDataReady: true })
    const latest = Array.from({ length: 50 }, (_, index) => dmMessage(`message-${index}`, channel.id))
    apiMocks.listDmMessages.mockResolvedValueOnce(latest).mockResolvedValueOnce([dmMessage('older', channel.id), latest[0]])
    renderHomePage(ROUTES.dm)
    const load = await screen.findByRole('button', { name: 'Load older' })
    fireEvent.click(load)
    await waitFor(() => expect(screen.getByTestId('dm-chat')).toHaveAttribute('data-message-count', '51'))
    expect(apiMocks.listDmMessages).toHaveBeenLastCalledWith(channel.id, null, latest[0].id)
    expect(screen.queryByRole('button', { name: 'Load older' })).not.toBeInTheDocument()
  })

  it('clears unread messages when returning focus to an already open DM', async () => {
    const channel = dmChannel('dm-focus')
    sessionStorage.setItem('voxpery-social-view', 'dm')
    apiMocks.listDmChannels.mockResolvedValue([channel])
    useAppStore.setState({ activeDmChannelId: channel.id, dmChannels: [channel], dmChannelIds: [channel.id], socialDataReady: true })
    apiMocks.listDmMessages.mockResolvedValue([dmMessage('latest', channel.id)])
    backgroundMocks.isAppBackgrounded.mockReturnValue(true)
    renderHomePage(ROUTES.dm)
    await waitFor(() => expect(screen.getByTestId('dm-chat')).toHaveAttribute('data-loading', 'false'))
    act(() => useAppStore.setState({ dmUnread: { [channel.id]: 1 } }))
    expect(apiMocks.markDmRead).not.toHaveBeenCalled()
    backgroundMocks.isAppBackgrounded.mockReturnValue(false)
    fireEvent.focus(window)
    await waitFor(() => expect(apiMocks.markDmRead).toHaveBeenCalledWith(channel.id, null))
    expect(useAppStore.getState().dmUnread[channel.id]).toBe(0)
  })

  it('prefetches DM history on hover and reuses the in-flight request on open', async () => {
    const channel = dmChannel('dm-cilo')
    let resolveMessages!: (messages: ReturnType<typeof dmMessage>[]) => void
    const pendingMessages = new Promise<ReturnType<typeof dmMessage>[]>((resolve) => {
      resolveMessages = resolve
    })
    useAppStore.setState({
      dmChannels: [channel],
      dmChannelIds: [channel.id],
      socialDataReady: true,
    })
    apiMocks.listDmChannels.mockResolvedValue([channel])
    apiMocks.listDmMessages.mockReturnValue(pendingMessages)

    renderHomePage()

    const dmButton = (await screen.findByText('cilo')).closest('button')
    expect(dmButton).not.toBeNull()
    fireEvent.pointerEnter(dmButton!)
    fireEvent.click(dmButton!)

    await waitFor(() => {
      expect(apiMocks.listDmMessages).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('dm-chat')).toHaveAttribute('data-loading', 'true')
    })

    await act(async () => {
      resolveMessages([dmMessage('message-1', channel.id)])
      await pendingMessages
    })

    await waitFor(() => {
      expect(screen.getByTestId('dm-chat')).toHaveAttribute('data-message-count', '1')
    })
  })

  it('orders the All friends tab with active friends first', async () => {
    apiMocks.listFriends.mockResolvedValue([
      friend('offline-a', 'Aaron', 'offline'),
      friend('online-z', 'Zed', 'online'),
      friend('dnd-b', 'Bella', 'dnd'),
      friend('offline-c', 'Clara', 'offline'),
      friend('online-a', 'Adam', 'online'),
    ])

    renderHomePage()

    fireEvent.click(await screen.findByRole('button', { name: 'All' }))

    await waitFor(() => {
      const friendRows = screen.getAllByRole('button', { name: /^Message / })
      expect(friendRows.map((row) => row.getAttribute('aria-label'))).toEqual([
        'Message Adam',
        'Message Bella',
        'Message Zed',
        'Message Aaron',
        'Message Clara',
      ])
    })
  })
})
