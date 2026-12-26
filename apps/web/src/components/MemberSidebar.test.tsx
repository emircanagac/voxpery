import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Channel, Server, User } from '../types'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { serverApi } from '../api'
import MemberSidebar from './MemberSidebar'

const localUser: User = {
  id: 'user-local',
  username: 'cooluser',
  email: 'cooluser@example.test',
  email_verified: true,
  status: 'online',
}

const server: Server = {
  id: 'server-1',
  name: 'Voxpery',
  owner_id: localUser.id,
  invite_code: 'invite',
}

const voiceChannel: Channel = {
  id: 'voice-1',
  server_id: server.id,
  name: 'General',
  channel_type: 'voice',
  position: 0,
}

describe('MemberSidebar profile interaction', () => {
  beforeEach(() => {
    useAuthStore.setState({ token: 'token', user: localUser, loggingOut: false })
    useAppStore.setState({
      servers: [server],
      activeServerId: server.id,
      activeChannelId: voiceChannel.id,
      channels: [voiceChannel],
      members: [
        {
          user_id: localUser.id,
          username: localUser.username,
          avatar_url: null,
          role: 'owner',
          status: 'online',
          role_color: null,
        },
        {
          user_id: 'peer-1',
          username: 'admin',
          avatar_url: null,
          about_me: 'Building a thoughtful community.',
          role: 'member',
          status: 'online',
          role_color: null,
          account_created_at: '2025-01-03T12:00:00.000Z',
          server_joined_at: '2025-02-04T12:00:00.000Z',
        },
      ],
      friends: [],
    })
  })

  it('opens profiles with left click and preserves the context menu', () => {
    const { container } = render(
      <MemoryRouter>
        <MemberSidebar
          canKickMembers={false}
          canBanMembers={false}
          canTimeoutMembers={false}
        />
      </MemoryRouter>,
    )

    const memberRow = screen.getByText('admin').closest('.member-item')
    expect(screen.getByText('admin')).toHaveAttribute('title', 'admin')
    expect(memberRow).not.toBeNull()
    const memberSidebar = container.querySelector('.member-sidebar')
    expect(memberSidebar).not.toBeNull()

    fireEvent.click(memberRow!)
    expect(screen.getByRole('dialog', { name: 'admin' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Close profile' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.contextMenu(memberRow!, { clientX: 120, clientY: 80 })
    const menu = screen.getByRole('menu', { name: 'Actions for admin' })
    expect(menu.parentElement).toBe(document.body)
    expect(memberSidebar).not.toContainElement(menu)
    fireEvent.scroll(menu)
    expect(menu).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'View profile (@admin)' }))

    expect(screen.getByRole('dialog', { name: 'admin' })).toBeVisible()
    expect(screen.getByText('Building a thoughtful community.')).toBeVisible()
    expect(screen.getByText('On Voxpery since')).toBeVisible()
    expect(screen.getByText('Joined server')).toBeVisible()
    expect(screen.queryByText('Server Profile')).not.toBeInTheDocument()
    expect(screen.queryByText('No custom roles.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Message' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Add friend' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Close profile' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens member actions from the keyboard and restores row focus', () => {
    render(
      <MemoryRouter>
        <MemberSidebar
          canKickMembers={false}
          canBanMembers={false}
          canTimeoutMembers={false}
        />
      </MemoryRouter>,
    )
    const member = screen.getByRole('button', { name: 'View profile for admin' })
    member.focus()
    fireEvent.keyDown(member, { key: 'ContextMenu' })
    const menu = screen.getByRole('menu', { name: 'Actions for admin' })
    expect(menu.querySelector('button')).toHaveFocus()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(menu).not.toBeInTheDocument()
    expect(member).toHaveFocus()
  })
})

describe('MemberSidebar search', () => {
  const second = { ...server, id: 'server-2', name: 'Second' }
  const people = (count: number) => Array.from({ length: count }, (_, index) => ({
    user_id: `member-${index}`, username: index === 0 ? 'Işıl' : `member${index}`, avatar_url: null, role: 'member',
    status: index % 2 ? 'online' : 'offline', role_color: null,
  }))
  const renderWith = (count: number) => {
    useAuthStore.setState({ token: 'token', user: localUser, loggingOut: false })
    useAppStore.setState({
      servers: [server, second], activeServerId: server.id, activeChannelId: voiceChannel.id, channels: [voiceChannel], friends: [], members: people(count),
    })
    render(
      <MemoryRouter>
        <MemberSidebar canKickMembers={false} canBanMembers={false} canTimeoutMembers={false} />
      </MemoryRouter>,
    )
  }
  const headings = () => screen.queryAllByRole('region').map((group) => group.getAttribute('aria-label'))

  it('is offered only where the list is long', () => {
    renderWith(25)
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    act(() => useAppStore.setState({ members: people(26) }))
    expect(screen.getByRole('searchbox', { name: 'Search members' })).toBeVisible()
  })

  it('narrows the groups while typing and clears with Escape or another server', () => {
    renderWith(30)
    expect(headings()).toEqual(['ONLINE — 15', 'OFFLINE — 15'])
    const box = screen.getByRole('searchbox')
    fireEvent.change(box, { target: { value: 'ISIL' } })
    expect(headings()).toEqual(['OFFLINE — 1'])
    expect(screen.getByText('Işıl')).toBeVisible()
    fireEvent.change(box, { target: { value: 'nobody' } })
    expect(headings()).toEqual([])
    expect(screen.getByRole('status')).toHaveTextContent('No members found.')

    const outerEscape = vi.fn()
    document.addEventListener('keydown', outerEscape)
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box).toHaveValue('')
    expect(headings()).toHaveLength(2)
    expect(outerEscape).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(outerEscape).toHaveBeenCalledOnce()
    document.removeEventListener('keydown', outerEscape)

    fireEvent.change(box, { target: { value: 'member1' } })
    act(() => useAppStore.setState({ activeServerId: second.id, members: people(30) }))
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(headings()).toHaveLength(2)
  })
})

describe('MemberSidebar moderation actions', () => {
  it('offers kicking only members the server would let this user kick', () => {
    const member = (user_id: string, username: string, highest_role_position: number) => ({
      user_id,
      username,
      avatar_url: null,
      role: 'member',
      status: 'online',
      role_color: null,
      highest_role_position,
    })
    useAuthStore.setState({ token: 'token', user: localUser, loggingOut: false })
    useAppStore.setState({
      servers: [{ ...server, owner_id: 'owner-1' }],
      activeServerId: server.id,
      activeChannelId: voiceChannel.id,
      channels: [voiceChannel],
      members: [
        { ...member('owner-1', 'founder', -1), role: 'owner' },
        member(localUser.id, localUser.username, 5),
        member('junior-1', 'junior', 10),
        member('peer-1', 'peer', 5),
        member('senior-1', 'senior', 2),
      ],
      friends: [],
    })
    render(
      <MemoryRouter>
        <MemberSidebar canKickMembers canBanMembers={false} canTimeoutMembers={false} />
      </MemoryRouter>,
    )
    const kickOffered = (username: string) => {
      fireEvent.contextMenu(screen.getByText(username).closest('.member-item')!, { clientX: 10, clientY: 10 })
      const offered = screen.queryByRole('menuitem', { name: 'Kick user' }) !== null
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
      return offered
    }

    expect(kickOffered('junior')).toBe(true)
    expect(kickOffered('peer')).toBe(false)
    expect(kickOffered('senior')).toBe(false)
    expect(kickOffered('founder')).toBe(false)
  })

  describe('timed-out members', () => {
    const timedOut = (until: string) => ({
      user_id: 'peer-1',
      username: 'muted',
      avatar_url: null,
      role: 'member',
      status: 'online',
      role_color: null,
      highest_role_position: 10,
      timed_out_until: until,
    })

    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    it('offers Remove timeout instead of a second timeout and clears it', async () => {
      const clear = vi.spyOn(serverApi, 'clearMemberTimeout').mockResolvedValue(undefined)
      useAuthStore.setState({ token: 'token', user: localUser, loggingOut: false })
      useAppStore.setState({
        servers: [server],
        activeServerId: server.id,
        activeChannelId: voiceChannel.id,
        channels: [voiceChannel],
        friends: [],
        members: [
          { user_id: localUser.id, username: localUser.username, avatar_url: null, role: 'owner', status: 'online', role_color: null },
          timedOut(new Date(Date.now() + 60 * 60_000).toISOString()),
        ],
      })
      render(
        <MemoryRouter>
          <MemberSidebar canKickMembers={false} canBanMembers={false} canTimeoutMembers />
        </MemoryRouter>,
      )
      fireEvent.contextMenu(screen.getByText('muted').closest('.member-item')!, { clientX: 10, clientY: 10 })
      expect(screen.queryByRole('menuitem', { name: 'Timeout user' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('menuitem', { name: 'Remove timeout' }))
      await waitFor(() => expect(clear).toHaveBeenCalledWith(server.id, 'peer-1', 'token'))
    })

    it('lifts a stored server mute and deafen from the member menu', async () => {
      const clear = vi.spyOn(serverApi, 'clearMemberVoiceModeration')
        .mockResolvedValue({ voice_server_muted: false, voice_server_deafened: false })
      useAuthStore.setState({ token: 'token', user: localUser, loggingOut: false })
      useAppStore.setState({
        servers: [server],
        activeServerId: server.id,
        activeChannelId: voiceChannel.id,
        channels: [voiceChannel],
        friends: [],
        members: [
          { user_id: localUser.id, username: localUser.username, avatar_url: null, role: 'owner', status: 'online', role_color: null },
          { ...timedOut(''), timed_out_until: null, username: 'quiet', voice_server_muted: true, voice_server_deafened: true },
        ],
      })
      render(
        <MemoryRouter>
          <MemberSidebar canKickMembers={false} canBanMembers={false} canTimeoutMembers={false} />
        </MemoryRouter>,
      )
      fireEvent.contextMenu(screen.getByText('quiet').closest('.member-item')!, { clientX: 10, clientY: 10 })
      fireEvent.click(screen.getByRole('menuitem', { name: 'Remove server mute and deafen' }))
      await waitFor(() => expect(clear).toHaveBeenCalledWith(server.id, 'peer-1', { muted: true, deafened: true }, 'token'))
      await waitFor(() => expect(useAppStore.getState().members.find((m) => m.user_id === 'peer-1')?.voice_server_muted).toBe(false))
    })

    it('drops the timeout badge when the timeout ends without another redraw', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      vi.setSystemTime(new Date('2026-11-28T12:00:00.000Z'))
      useAuthStore.setState({ token: 'token', user: localUser, loggingOut: false })
      useAppStore.setState({
        servers: [server],
        activeServerId: server.id,
        activeChannelId: voiceChannel.id,
        channels: [voiceChannel],
        friends: [],
        members: [
          { user_id: localUser.id, username: localUser.username, avatar_url: null, role: 'owner', status: 'online', role_color: null },
          timedOut('2026-11-28T12:05:00.000Z'),
        ],
      })
      render(
        <MemoryRouter>
          <MemberSidebar canKickMembers={false} canBanMembers={false} canTimeoutMembers />
        </MemoryRouter>,
      )
      expect(screen.getByRole('img', { name: /Timed out until/ })).toBeInTheDocument()
      act(() => { vi.advanceTimersByTime(5 * 60_000 + 100) })
      expect(screen.queryByRole('img', { name: /Timed out until/ })).not.toBeInTheDocument()
    })
  })
})
