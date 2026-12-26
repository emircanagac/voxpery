import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dmApi } from '../api'
import { channelApi } from '../api/channels'
import type { Friend } from '../api/contracts'
import { useAppStore } from '../stores/app'
import type { Channel, Server } from '../types'
import VoiceAlone from './VoiceAlone'

const channel = { id: 'voice-1', server_id: 'server-1', name: 'Lounge', channel_type: 'voice' } as Channel
const friend = (id: string, status: string): Friend => ({ id, username: id, avatar_url: null, status }) as Friend

describe('VoiceAlone', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAppStore.setState({
      servers: [{ id: 'server-1', name: 'Campfire', invite_code: 'abc' } as Server],
      channelsByServerId: { 'server-1': [channel] },
      friends: [friend('luna', 'online'), friend('kai', 'dnd'), friend('sleepy', 'offline'), friend('outsider', 'online')],
    })
    vi.spyOn(dmApi, 'getOrCreateChannel').mockImplementation(async (userId) => ({ id: `dm-${userId}` }) as never)
  })

  it('asks an online friend who can come, once', async () => {
    vi.spyOn(channelApi, 'friends').mockResolvedValue(['luna', 'kai', 'sleepy'])
    const send = vi.spyOn(dmApi, 'sendMessage').mockResolvedValue({} as never)
    const { unmount } = render(<VoiceAlone channelId="voice-1">me</VoiceAlone>)

    fireEvent.click(await screen.findByRole('button', { name: 'Invite luna to Lounge' }))
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      expect.stringContaining('kaiDo Not Disturb'), expect.stringContaining('lunaOnline'),
    ])
    expect(await screen.findByText('Sent')).toBeVisible()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0].slice(0, 2)).toEqual(['dm-luna', `Join me in Lounge: ${window.location.origin}/servers/server-1/voice-1`])

    // Leaving and coming back does not let the same person be asked again.
    unmount()
    render(<VoiceAlone channelId="voice-1">me</VoiceAlone>)
    expect(await screen.findByRole('button', { name: 'Invite kai to Lounge' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Invite luna to Lounge' })).toBeNull()
  })

  it('says why an invite did not go out and lets it be tried again', async () => {
    vi.spyOn(channelApi, 'friends').mockResolvedValue(['kai'])
    vi.spyOn(dmApi, 'sendMessage').mockRejectedValue(new Error('No, thanks'))
    render(<VoiceAlone channelId="voice-1">me</VoiceAlone>)
    fireEvent.click(await screen.findByRole('button', { name: 'Invite kai to Lounge' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No, thanks')
    expect(screen.getByRole('button', { name: 'Invite kai to Lounge' })).toBeEnabled()
  })

  it('shows only the link row when no friend can come', async () => {
    const friends = vi.spyOn(channelApi, 'friends').mockResolvedValue(['sleepy'])
    render(<VoiceAlone channelId="voice-1">me</VoiceAlone>)
    await waitFor(() => expect(friends).toHaveBeenCalled())
    expect(screen.getByText("You're the first one here")).toBeVisible()
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy invite link' })).toBeVisible()
  })
})
