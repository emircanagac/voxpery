import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Channel, Friend, MemberInfo, Server } from '../api'
import { friendApi, serverApi } from '../api'
import { blockApi } from '../api/blocks'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { isBlocked } from '../stores/blocks'
import { openPersonMenu, usePeopleStore, type PersonPlace, type ServerPermissions } from '../stores/people'
import { useSocketStore } from '../stores/socket'
import { useToastStore } from '../stores/toast'
import { getRemotePlaybackVolume, readRemotePlaybackVolumes, writeRemotePlaybackVolumes } from '../webrtc/remotePlaybackVolume'
import PeopleHost from './PeopleHost'

const server: Server = { id: 'server-1', name: 'Test Server', owner_id: 'owner-1', invite_code: 'test-server' }
const channel = (id: string, name: string): Channel => ({ id, server_id: server.id, name, channel_type: 'voice', position: 0 })
const lounge = channel('voice-1', 'Lounge')
const support = channel('voice-2', 'Support')
const person = (user_id: string, username: string, highest_role_position: number): MemberInfo => ({
  user_id, username, avatar_url: null, role: 'member', status: 'online', role_color: null, highest_role_position,
})
const me = person('me', 'myself', 5)
const junior = person('junior-1', 'junior', 10)

const none: ServerPermissions = {
  serverId: server.id, kick: false, ban: false, timeout: false, mute: false, deafen: false, move: false, disconnect: false, report: vi.fn(),
}
const allowed = (...names: Array<keyof ServerPermissions>) => ({ ...none, ...Object.fromEntries(names.map((name) => [name, true])) })
const silent = { muted: false, deafened: false, serverMuted: false, serverDeafened: false, screenSharing: false, cameraOn: false }

function Location() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname} {JSON.stringify(location.state)}</output>
}

function open(member: MemberInfo, place: PersonPlace = { serverId: server.id, inVoice: true }) {
  const trigger = document.body.querySelector<HTMLButtonElement>('[data-testid="row"]')!
  act(() => openPersonMenu(member, place, { trigger, point: { x: 10, y: 10 } }))
  return screen.getByRole('menu', { name: new RegExp(`ctions for ${member.username}$`) })
}

const item = (name: string) => screen.getByRole('menuitem', { name })
const noItem = (name: string | RegExp) => expect(screen.queryByRole('menuitem', { name })).toBeNull()

beforeEach(() => {
  localStorage.clear()
  useAppStore.getState().resetSessionState()
  useAuthStore.setState({ token: 'token', user: { id: 'me', username: 'myself', email: 'me@example.test', email_verified: true, status: 'online' }, loggingOut: false })
  useSocketStore.setState({ send: vi.fn(), disconnectedSince: null })
  useAppStore.setState({
    servers: [server],
    activeServerId: server.id,
    channels: [lounge, support],
    members: [me, junior],
    voiceStates: { [junior.user_id]: lounge.id },
    voiceControls: { [junior.user_id]: silent },
    friends: [],
  })
  usePeopleStore.setState({ menu: null, profile: null, server: none, ownVoice: null })
  render(
    <MemoryRouter>
      <button data-testid="row">row</button>
      <Routes><Route path="*" element={<Location />} /></Routes>
      <PeopleHost />
    </MemoryRouter>,
  )
})

afterEach(() => vi.restoreAllMocks())

describe('person menu', () => {
  it('shows an ordinary member only what they may do', () => {
    const menu = open(junior)
    expect(menu).toHaveTextContent('Online · in Lounge')
    expect(within(menu).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual([
      'Profile', 'Message', 'Note', 'Mute for me', 'Add friend', 'Report', 'Block…',
    ])
    fireEvent.click(item('Message'))
    expect(screen.getByTestId('location')).toHaveTextContent('/dm {"openDmUserId":"junior-1"}')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('does not call someone offline while the connection is lost', async () => {
    useAppStore.setState({ members: [me, { ...junior, status: 'offline' }], voiceStates: {} })
    act(() => useSocketStore.setState({ disconnectedSince: Date.now() - 10_000 }))
    const menu = open({ ...junior, status: 'offline' })
    await waitFor(() => expect(menu).toHaveTextContent('Status unknown'))
    expect(menu).not.toHaveTextContent('Offline')
  })

  it('opens the profile, and the note in it', () => {
    vi.spyOn(serverApi, 'get').mockRejectedValue(new Error('offline'))
    open(junior)
    fireEvent.click(item('Profile'))
    expect(screen.getByRole('dialog', { name: 'junior' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Message' }))
    expect(screen.getByTestId('location')).toHaveTextContent('junior-1')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sets the voice volume up to 200 percent without touching their stream', () => {
    writeRemotePlaybackVolumes({ 'screen:junior-1': 0 })
    open(junior)
    const slider = screen.getByRole('slider', { name: 'Voice volume for junior' })
    expect(slider).toHaveAttribute('max', '200')
    fireEvent.change(slider, { target: { value: '200' } })
    expect(getRemotePlaybackVolume(readRemotePlaybackVolumes(), 'voice', junior.user_id)).toBe(200)
    expect(getRemotePlaybackVolume(readRemotePlaybackVolumes(), 'screen', junior.user_id)).toBe(0)
  })

  it('mutes a person for the viewer alone and brings their level back', () => {
    open(junior)
    const level = () => getRemotePlaybackVolume(readRemotePlaybackVolumes(), 'voice', junior.user_id)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '140' } })
    fireEvent.click(item('Mute for me'))
    expect(level()).toBe(0)
    fireEvent.click(item('Unmute for me'))
    expect(level()).toBe(140)
    expect(useSocketStore.getState().send).not.toHaveBeenCalled()
  })

  it('blocks a person after a question and then offers only to unblock them', async () => {
    const block = vi.spyOn(blockApi, 'block').mockResolvedValue(undefined)
    const unblock = vi.spyOn(blockApi, 'unblock').mockResolvedValue(undefined)
    open(junior)
    fireEvent.click(item('Block…'))
    const question = screen.getByRole('dialog', { name: 'Block junior?' })
    expect(block).not.toHaveBeenCalled()
    fireEvent.click(within(question).getByRole('button', { name: 'Block' }))
    await waitFor(() => expect(question).not.toBeInTheDocument())
    expect(block).toHaveBeenCalledWith(junior.user_id, 'token')

    open(junior)
    noItem('Message')
    noItem('Add friend')
    noItem('Block…')
    expect(item('Unmute for me')).toBeVisible()
    fireEvent.click(item('Unblock'))
    await waitFor(() => expect(isBlocked(junior.user_id)).toBe(false))
    expect(unblock).toHaveBeenCalledWith(junior.user_id, 'token')
  })

  it('groups what changes for everyone and folds the moderation of a voice moderator', () => {
    act(() => usePeopleStore.setState({ server: allowed('mute', 'deafen', 'move', 'disconnect', 'kick') }))
    // Same or higher role: voice permissions still count, kicking does not.
    act(() => useAppStore.setState({ members: [me, { ...junior, highest_role_position: 5 }] }))
    open(junior)
    const group = within(screen.getByRole('group', { name: 'For everyone in the channel' }))
    expect(group.getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Mute microphone', 'Deafen', 'Move to…', 'Disconnect'])
    fireEvent.click(item('Roles and moderation'))
    expect(item('Report')).toBeVisible()
    noItem('Kick from server…')
    fireEvent.click(item('Move to…'))
    noItem('Lounge')
    fireEvent.click(item('Support'))
    expect(useSocketStore.getState().send).toHaveBeenCalledWith('MoveVoiceMember', {
      request_id: expect.any(String), target_user_id: junior.user_id, channel_id: support.id,
    })
  })

  it('offers kicking only people the server would let the viewer kick', () => {
    const people = [person('peer-1', 'peer', 5), person('senior-1', 'senior', 2), person('owner-1', 'founder', -1)]
    act(() => {
      usePeopleStore.setState({ server: allowed('kick', 'ban', 'timeout') })
      useAppStore.setState({ members: [me, junior, ...people] })
    })
    for (const target of people) {
      open(target, { serverId: server.id })
      noItem('Kick from server…')
      noItem('Ban…')
      noItem('Time out…')
    }
    open(junior, { serverId: server.id })
    expect(item('Kick from server…')).toHaveClass('danger')
    expect(item('Time out…')).toBeVisible()
    fireEvent.click(item('Ban…'))
    expect(screen.getByRole('dialog')).toHaveTextContent('junior')
  })

  it('offers Remove timeout instead of a second timeout and clears it', async () => {
    const clear = vi.spyOn(serverApi, 'clearMemberTimeout').mockResolvedValue(undefined)
    act(() => {
      usePeopleStore.setState({ server: allowed('timeout') })
      useAppStore.setState({ members: [me, { ...junior, timed_out_until: new Date(Date.now() + 3_600_000).toISOString() }] })
    })
    open(junior, { serverId: server.id })
    noItem('Time out…')
    fireEvent.click(item('Remove timeout'))
    await waitFor(() => expect(clear).toHaveBeenCalledWith(server.id, junior.user_id, 'token'))
  })

  it('lifts a stored server mute and deafen of someone who left voice', async () => {
    const clear = vi.spyOn(serverApi, 'clearMemberVoiceModeration').mockResolvedValue({ voice_server_muted: false, voice_server_deafened: false })
    act(() => {
      usePeopleStore.setState({ server: allowed('mute', 'deafen') })
      useAppStore.setState({ voiceStates: {}, members: [me, { ...junior, voice_server_muted: true, voice_server_deafened: true }] })
    })
    open(junior, { serverId: server.id })
    fireEvent.click(item('Remove server mute and deafen'))
    await waitFor(() => expect(clear).toHaveBeenCalledWith(server.id, junior.user_id, { muted: true, deafened: true }, 'token'))
    await waitFor(() => expect(useAppStore.getState().members.find((entry) => entry.user_id === junior.user_id)?.voice_server_muted).toBe(false))
  })

  it('leaves the server out for someone who is no longer a member', () => {
    act(() => {
      usePeopleStore.setState({ server: allowed('kick', 'ban', 'timeout', 'mute') })
      useAppStore.setState({ members: [me], voiceStates: {} })
    })
    const menu = open(junior, { serverId: server.id })
    expect(within(menu).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Profile', 'Message', 'Note', 'Add friend', 'Block…'])
  })

  it('follows a friend request from sending it to accepting one', async () => {
    const request = { id: 'request-1', requester_id: 'me', requester_username: 'myself', receiver_id: junior.user_id, receiver_username: 'junior', requester_avatar_url: null, receiver_avatar_url: null, mutual_server_name: null, status: 'pending', created_at: '2026-12-29T10:00:00.000Z' }
    const send = vi.spyOn(friendApi, 'sendRequest').mockResolvedValue({ message: '', status: 'sent' })
    const requests = vi.spyOn(friendApi, 'requests').mockResolvedValue({ incoming: [], outgoing: [request] })
    open(junior)
    fireEvent.click(item('Add friend'))
    await waitFor(() => expect(useToastStore.getState().toasts.at(-1)?.title).toBe('Friend request sent'))
    expect(send).toHaveBeenCalledExactlyOnceWith('junior', 'token')
    open(junior)
    expect(item('Friend request sent')).toBeDisabled()
    noItem('Add friend')

    // Their request came first, and this window did not know yet: nothing was sent.
    const received = { ...request, requester_id: junior.user_id, requester_username: 'junior', receiver_id: 'me', receiver_username: 'myself' }
    act(() => useAppStore.setState({ friendRequests: { incoming: [], outgoing: [] } }))
    send.mockResolvedValue({ message: '', status: 'already_received' })
    requests.mockResolvedValue({ incoming: [received], outgoing: [] })
    open(junior)
    fireEvent.click(item('Add friend'))
    await waitFor(() => expect(useToastStore.getState().toasts.at(-1)?.message).toBe('junior already sent you a request. Accept it under Requests.'))

    const accept = vi.spyOn(friendApi, 'acceptRequest').mockResolvedValue(undefined)
    vi.spyOn(friendApi, 'list').mockResolvedValue([{ id: junior.user_id, username: 'junior', avatar_url: null, status: 'online' }])
    open(junior)
    fireEvent.click(item('Accept friend request'))
    await waitFor(() => expect(useAppStore.getState().friends).toHaveLength(1))
    expect(accept).toHaveBeenCalledExactlyOnceWith('request-1', 'token')
  })

  it('removes a friend only after a question, from the places outside servers', async () => {
    const friend: Friend = { id: junior.user_id, username: junior.username, avatar_url: null, status: 'online' }
    const remove = vi.spyOn(friendApi, 'remove').mockResolvedValue(undefined as never)
    act(() => useAppStore.setState({ friends: [friend], voiceStates: {} }))
    open(junior, { serverId: server.id })
    noItem('Remove friend…')
    noItem('Add friend')
    open(junior, { serverId: null })
    fireEvent.click(item('Remove friend…'))
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith(junior.user_id, 'token'))
  })
})

describe('own menu', () => {
  it('has no way to message, hear or move oneself', () => {
    act(() => {
      usePeopleStore.setState({ server: allowed('move', 'disconnect', 'mute', 'deafen') })
      useAppStore.setState({ voiceStates: { me: lounge.id } })
    })
    const menu = open(me)
    expect(within(menu).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['View profile'])
  })

  it('controls the call of this device', () => {
    const own = { muteLocked: false, deafenLocked: false, toggleMute: vi.fn(), toggleDeafen: vi.fn(), toggleCamera: vi.fn(), leave: vi.fn() }
    act(() => {
      useAppStore.setState({ voiceStates: { me: lounge.id } })
      usePeopleStore.setState({ ownVoice: { channelId: lounge.id, muted: true, deafened: false, cameraOn: false, ...own } })
    })
    open(me)
    fireEvent.click(item('Unmute microphone'))
    expect(own.toggleMute).toHaveBeenCalledOnce()
    const menu = open(me)
    expect(within(menu).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual([
      'Unmute microphone', 'Deafen', 'Turn on camera', 'Voice settings', 'View profile', 'Leave voice',
    ])
    fireEvent.click(item('Leave voice'))
    expect(own.leave).toHaveBeenCalledOnce()
  })

  it('offers only the permitted release of a server mute and deafen', () => {
    act(() => {
      usePeopleStore.setState({ server: allowed('mute') })
      useAppStore.setState({ voiceStates: { me: lounge.id }, voiceControls: { me: { ...silent, serverMuted: true, serverDeafened: true } } })
    })
    open(me)
    noItem('Remove server deafen')
    fireEvent.click(item('Remove server mute'))
    expect(useSocketStore.getState().send).toHaveBeenCalledWith('SetVoiceControl', {
      target_user_id: 'me', muted: false, deafened: true, screen_sharing: false, camera_on: false,
    })
  })
})
