import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DmChannel, Friend } from '../api'
import { userNoteApi } from '../api/userNotes'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import { useSocketStore } from '../stores/socket'
import type { User } from '../types'
import DmListItem from '../pages/DmListItem'
import DmPeerPanel from './DmPeerPanel'
import FriendList from './friends/FriendList'
import MemberProfileDialog from './MemberProfileDialog'

const channel = {
  id: 'dm-1', peer_id: 'alice', peer_username: 'alice', peer_avatar_url: null, peer_status: 'dnd',
  peer_banner_url: '/api/images/users/alice/banner?v=1', peer_about_me: 'Night player', peer_account_created_at: '2025-01-03T12:00:00.000Z',
} as DmChannel

describe('MemberProfileDialog', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useAppStore.setState({ dmChannels: [] })
    useAuthStore.setState({ user: null })
    useSocketStore.setState({ disconnectedSince: null })
  })

  it('puts the private note last and fills a short record from the direct message', () => {
    useAppStore.setState({ dmChannels: [channel] })
    render(<MemberProfileDialog
      member={{ user_id: 'alice', username: 'alice', role: '', roles: ['VIP'] }}
      isServerOwner={false}
      onClose={vi.fn()}
      actions={{ canSendDm: true, canAddFriend: false, onSendDm: vi.fn() }}
    />)
    const parts = [screen.getByRole('button', { name: 'Message' }), screen.getByText('VIP'), screen.getByText('Night player'),
      screen.getByText('On Voxpery since'), screen.getByRole('textbox', { name: 'Your note' })]
    parts.reduce((before, after) => {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      return after
    })
  })

  it('shows a note saved in the profile card in the direct message panel too', async () => {
    vi.spyOn(userNoteApi, 'get').mockResolvedValue({ note: 'old', updated_at: null })
    const save = vi.spyOn(userNoteApi, 'save').mockResolvedValue({ note: 'new', updated_at: null })
    render(<>
      <DmPeerPanel channel={channel} />
      <MemberProfileDialog member={{ user_id: 'alice', username: 'alice', role: '' }} isServerOwner={false} onClose={vi.fn()} />
    </>)
    const panel = screen.getByRole('region', { name: 'Profile of alice' })
    expect(within(panel).getByText('Do Not Disturb')).toBeVisible()
    expect(within(panel).getByText('Night player')).toBeVisible()
    expect(within(panel).getByText('Jan 3, 2025')).toBeVisible()
    const inCard = within(screen.getByRole('dialog')).getByRole('textbox', { name: 'Your note' })
    await waitFor(() => expect(inCard).toHaveValue('old'))
    fireEvent.change(inCard, { target: { value: 'new' } })
    fireEvent.blur(inCard)
    await waitFor(() => expect(within(panel).getByRole('textbox', { name: 'Note' })).toHaveValue('new'))
    expect(save).toHaveBeenCalledOnce()
  })

  it('calls the status of others unknown while the connection is lost, but not the own one', async () => {
    useAuthStore.setState({ user: { id: 'me', username: 'me' } as User })
    useSocketStore.setState({ disconnectedSince: Date.now() - 10_000 })
    render(<>
      <DmPeerPanel channel={{ ...channel, peer_status: 'offline' }} />
      <MemberProfileDialog member={{ user_id: 'alice', username: 'alice', role: '', status: 'offline' }} isServerOwner={false} onClose={vi.fn()} />
      <FriendList friends={[{ id: 'alice', username: 'alice', status: 'offline' } as Friend]} openingPeerId={null} onMessage={vi.fn()} />
      <DmListItem channel={{ ...channel, peer_status: 'offline' }} active={false} unread={0} muted={false} myUserId="me" onOpen={vi.fn()} onPrefetch={vi.fn()} onMenu={vi.fn()} onHide={vi.fn()} />
      <section aria-label="own card">
        <MemberProfileDialog member={{ user_id: 'me', username: 'me', role: '', status: 'offline' }} isServerOwner={false} onClose={vi.fn()} />
      </section>
    </>)
    // The panel, the card, the group and the row of the friends page, and the conversation in the list.
    await waitFor(() => expect(screen.getAllByText('Status unknown')).toHaveLength(5))
    expect(screen.getByRole('button', { name: /^Open DM with/ })).toHaveAccessibleDescription(/^Status unknown/)
    expect(screen.getAllByText('Offline')).toHaveLength(1)
    expect(within(screen.getByRole('region', { name: 'own card' })).getByText('Offline')).toBeVisible()
  })

  it('traps keyboard focus and closes with Escape', () => {
    const onClose = vi.fn()
    render(<MemberProfileDialog
      member={{ user_id: 'alice', username: 'alice', role: 'member' }}
      isServerOwner={false}
      onClose={onClose}
      actions={{ canSendDm: true, canAddFriend: true, onSendDm: vi.fn(), onAddFriend: vi.fn() }}
    />)
    const close = screen.getByRole('button', { name: 'Close profile' })
    const message = screen.getByRole('button', { name: 'Message' })
    expect(close).toHaveFocus()
    message.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(close).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(message).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })
})
