import { afterEach, describe, expect, it } from 'vitest'
import type { Channel } from './api'
import { useAppStore } from './stores/app'
import { channelLabel, openChannelChat, shownChatChannelId } from './voiceChat'

const channels = [
  { id: 'text', name: 'general', server_id: 's', channel_type: 'text' },
  { id: 'voice', name: 'Lounge', server_id: 's', channel_type: 'voice' },
] as Channel[]

describe('the chat of a voice channel', () => {
  afterEach(() => useAppStore.getState().resetSessionState())

  it('counts as shown only while it is open', () => {
    const shown = (activeChannelId: string | null, openVoiceChatId: string | null) => shownChatChannelId({ activeChannelId, channelsByServerId: { s: channels }, openVoiceChatId })
    expect(shown('text', null)).toBe('text')
    expect(shown('voice', null)).toBeNull()
    expect(shown('voice', 'voice')).toBe('voice')
    expect(shown('text', 'voice')).toBe('text')
    expect(shown(null, 'voice')).toBeNull()
  })

  it('opens with the channel when its messages are asked for', () => {
    useAppStore.setState({ channelsByServerId: { s: channels } })
    openChannelChat('text')
    expect(useAppStore.getState()).toMatchObject({ activeChannelId: 'text', openVoiceChatId: null })
    openChannelChat('voice')
    expect(useAppStore.getState()).toMatchObject({ activeChannelId: 'voice', openVoiceChatId: 'voice' })
  })

  it('writes text channels with # and voice channels without', () => {
    expect(channels.map(channelLabel)).toEqual(['#general', 'Lounge'])
  })
})
