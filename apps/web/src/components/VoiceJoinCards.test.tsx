import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serverApi, type Channel, type Friend, type MemberInfo, type Server } from '../api'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { rememberLastVoiceChannelId } from '../voiceRooms'
import VoiceJoinCards from './VoiceJoinCards'
import { joinVoiceChannelInPlace } from './voiceChannelNavigation'

vi.mock('./voiceChannelNavigation', () => ({ joinVoiceChannelInPlace: vi.fn(async () => {}) }))

const servers = ['One', 'Two', 'Three'].map((name) => ({ id: name.toLowerCase(), name } as Server))
const channelsByServerId = Object.fromEntries(servers.map(({ id, name }) => [id, [
  { id: `voice-${id}`, name: `Room ${name}`, server_id: id, channel_type: 'voice', my_permissions: (1 << 0) | (1 << 10) } as Channel,
]]))
const renderCards = (props: Partial<Parameters<typeof VoiceJoinCards>[0]> = {}) => render(
  <VoiceJoinCards viewedServerId="one" friendsShownElsewhere={false} isCompact={false} {...props} />,
)
const initialApp = useAppStore.getState()
let loadServer: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  localStorage.clear()
  vi.mocked(joinVoiceChannelInPlace).mockClear()
  loadServer = vi.spyOn(serverApi, 'get').mockResolvedValue({ members: [] } as unknown as Awaited<ReturnType<typeof serverApi.get>>)
  useAuthStore.setState({ user: { id: 'me' } as never, token: null })
  useAppStore.setState({
    servers, channelsByServerId, serversLoading: false, membersByServerId: {}, mutedServerIds: [],
    friends: [{ id: 'pal', username: 'Pal', status: 'online', avatar_url: null } as Friend],
    voiceStates: { pal: 'voice-two', u1: 'voice-two', u2: 'voice-two', u3: 'voice-two' },
  })
})
afterEach(() => {
  cleanup()
  loadServer.mockRestore()
  useAppStore.setState(initialApp, true)
})

describe('VoiceJoinCards', () => {
  it('shows who is in voice and joins with the microphone on or off', async () => {
    loadServer.mockResolvedValue({ members: [{ user_id: 'u1', username: 'Una' }, { user_id: 'u2', username: 'Ugo' }] as MemberInfo[] })
    renderCards()
    const card = within(screen.getByRole('group', { name: 'Two / Room Two' }))
    expect(card.getByText('4 people')).toBeInTheDocument()
    // Names of people who are not friends come from the server's member list, loaded for its card.
    await waitFor(() => expect(card.getByTitle('Pal, Una +2')).toHaveTextContent('PU+2'))
    expect(loadServer).toHaveBeenCalledTimes(1)

    fireEvent.click(card.getByRole('button', { name: 'Join Room Two' }))
    expect(joinVoiceChannelInPlace).toHaveBeenLastCalledWith('voice-two')
    fireEvent.click(card.getByRole('button', { name: 'Join Room Two with your microphone off' }))
    expect(joinVoiceChannelInPlace).toHaveBeenLastCalledWith('voice-two', { muted: true })
  })

  it('follows people joining and leaving, and locks the buttons while a join connects', () => {
    renderCards()
    act(() => useAppStore.setState({ voiceStates: { pal: 'voice-two' }, joiningVoiceChannelId: 'voice-two' }))
    expect(screen.getByText('1 person')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Join Room Two' })).toBeDisabled()
    act(() => useAppStore.setState({ voiceStates: {} }))
    expect(screen.getByRole('group', { name: 'One / Room One' })).toHaveTextContent('No one here yet')
  })

  it('shows one card and a list of the others in a narrow layout', () => {
    useAppStore.setState({ voiceStates: { pal: 'voice-two', a: 'voice-one', b: 'voice-three', c: 'voice-three' } })
    renderCards({ isCompact: true, viewedServerId: null })
    expect(screen.getAllByRole('group', { name: /Room/ })).toHaveLength(1)
    const more = screen.getByRole('button', { name: '2 more in voice' })
    fireEvent.click(more)
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['THRoom Three Three2 people', 'ONRoom One One1 person'])
    expect(items[0]).toHaveFocus()
    fireEvent.keyDown(items[0], { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(more).toHaveFocus()

    fireEvent.click(more)
    fireEvent.click(screen.getByRole('menuitem', { name: /Room Three/ }))
    expect(joinVoiceChannelInPlace).toHaveBeenLastCalledWith('voice-three')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('offers the channel used last while nobody is in voice', () => {
    rememberLastVoiceChannelId('me', 'voice-three')
    useAppStore.setState({ voiceStates: {} })
    renderCards()
    expect(screen.getByRole('group', { name: 'Three / Room Three' })).toHaveTextContent('Last used · no one here yet')
    expect(loadServer).not.toHaveBeenCalled()
  })

  it('offers to create or join a server to an account without one', () => {
    useAppStore.setState({ servers: [], channelsByServerId: {}, voiceStates: {} })
    renderCards()
    fireEvent.click(screen.getByRole('button', { name: 'Create a server' }))
    expect(useAppStore.getState().showCreateServer).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Join with an invite' }))
    expect(useAppStore.getState().showJoinServer).toBe(true)
  })
})
