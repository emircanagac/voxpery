import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Channel } from '../api'
import { useAppStore } from '../stores/app'
import VoiceChannelView from './VoiceChannelView'

const VIEW_AND_CONNECT = (1 << 0) | (1 << 10)
const voice = (id: string, name: string, my_permissions = VIEW_AND_CONNECT) => ({ id, name, server_id: 's', channel_type: 'voice', my_permissions }) as Channel

const renderView = (props: Partial<Parameters<typeof VoiceChannelView>[0]> = {}) => render(
  <VoiceChannelView
    channel={voice('voice-1', 'Lounge')}
    currentUserId="me"
    chatOpen={false}
    onToggleChat={vi.fn()}
    onOpenMembers={vi.fn()}
    {...props}
  />,
)

describe('VoiceChannelView', () => {
  afterEach(() => useAppStore.setState({ serverUnreadByChannel: {}, serverMentionsByChannel: {} }))

  it('offers to join an empty voice channel instead of leaving the stage blank', () => {
    renderView({ channel: voice('voice-1', 'Lounge') })
    expect(screen.getByRole('heading', { name: 'No one is here yet' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Join voice' })).toBeInTheDocument()
  })

  it('shows what a connecting join waits for and lets it be cancelled instead of offering Join voice again', () => {
    const cancel = vi.fn()
    const voiceWindow = window as Window & { __voxperyCancelVoiceJoin?: () => void }
    voiceWindow.__voxperyCancelVoiceJoin = cancel
    useAppStore.setState({ joiningVoiceChannelId: 'voice-1', voiceJoinStage: 'connectionMs' })
    try {
      const { unmount } = renderView({ channel: voice('voice-1', 'Lounge') })
      expect(screen.getByRole('status')).toHaveTextContent('Connecting to Lounge… Connecting to the voice server.')
      expect(screen.queryByRole('button', { name: 'Join voice' })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel joining Lounge' }))
      expect(cancel).toHaveBeenCalledOnce()
      unmount()

      // While another channel is connecting, this one cannot start a second join.
      renderView({ channel: voice('voice-2', 'Studio') })
      expect(screen.getByRole('button', { name: 'Join voice' })).toBeDisabled()
    } finally {
      useAppStore.setState({ joiningVoiceChannelId: null, voiceJoinStage: null })
      delete voiceWindow.__voxperyCancelVoiceJoin
    }
  })

  it('offers to try again after a voice join failed', () => {
    useAppStore.setState({ voiceJoinFailedChannelId: 'voice-1' })
    try {
      renderView({ channel: voice('voice-1', 'Lounge') })
      expect(screen.getByRole('alert')).toHaveTextContent('Could not connect to Lounge.')
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    } finally {
      useAppStore.setState({ voiceJoinFailedChannelId: null })
    }
  })

  it('offers to move a call from another device instead of hiding the join button', () => {
    useAppStore.setState({ voiceStates: { 'me': 'voice-1' }, joinedVoiceChannelId: null })
    try {
      const { unmount } = renderView({
        channel: voice('voice-1', 'Lounge'),
        currentUserId: 'me',
      })
      expect(screen.getByRole('status')).toHaveTextContent('You are in this channel on another device.')
      expect(screen.getByRole('button', { name: 'Join here' })).toBeInTheDocument()
      unmount()

      renderView({
        channel: voice('voice-2', 'Studio'),
        currentUserId: 'me',
      })
      expect(screen.getByRole('status')).toHaveTextContent('You are in voice on another device.')
      expect(screen.getByRole('button', { name: 'Join here' })).toBeInTheDocument()
    } finally {
      useAppStore.setState({ voiceStates: {}, joinedVoiceChannelId: null })
    }
  })

  it('does not offer to join without the permission', () => {
    renderView({ channel: voice('voice-1', 'Lounge', 1) })
    expect(screen.queryByRole('button', { name: 'Join voice' })).not.toBeInTheDocument()
    expect(screen.getByText("You don't have permission to connect to this voice channel.")).toBeInTheDocument()
  })

  it('tells on the chat button what is unread', () => {
    useAppStore.setState({ serverUnreadByChannel: { 'voice-1': 3 } })
    const onToggleChat = vi.fn()
    const { rerender } = renderView({ onToggleChat })
    const button = screen.getByRole('button', { name: 'Open chat, 3 unread messages' })
    expect(button).toHaveTextContent('3')
    fireEvent.click(button)
    expect(onToggleChat).toHaveBeenCalledOnce()
    rerender(<VoiceChannelView channel={voice('voice-1', 'Lounge')} currentUserId="me" chatOpen onToggleChat={onToggleChat} onOpenMembers={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Close chat' })).toHaveAttribute('aria-pressed', 'true')
  })
})
