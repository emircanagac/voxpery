import type { Channel } from './api'
import { useAppStore } from './stores/app'

/** How a channel is written in running text: "#general" for text, the bare name for voice. */
export function channelLabel(channel: Pick<Channel, 'name' | 'channel_type'>): string {
  return channel.channel_type === 'voice' ? channel.name : `#${channel.name}`
}

// Not `channels`: that list is of the server on screen and is filled a moment after a channel opens.
function findChannel(channelsByServerId: Record<string, Channel[]>, channelId: string): Channel | undefined {
  for (const channels of Object.values(channelsByServerId)) {
    const channel = channels.find((entry) => entry.id === channelId)
    if (channel) return channel
  }
  return undefined
}

type OpenChannelState = Pick<ReturnType<typeof useAppStore.getState>, 'activeChannelId' | 'channelsByServerId' | 'openVoiceChatId'>

/**
 * The channel whose messages are on screen. Opening a voice channel alone does not count: its
 * chat is a panel of its own, and nothing is loaded or marked read while that is closed.
 */
export function shownChatChannelId({ activeChannelId, channelsByServerId, openVoiceChatId }: OpenChannelState): string | null {
  if (!activeChannelId || activeChannelId === openVoiceChatId) return activeChannelId
  return findChannel(channelsByServerId, activeChannelId)?.channel_type === 'voice' ? null : activeChannelId
}

/** Opens a channel so that its messages show: for a voice channel, with its chat. */
export function openChannelChat(channelId: string): void {
  const { channelsByServerId, setActiveChannel, setOpenVoiceChat } = useAppStore.getState()
  if (findChannel(channelsByServerId, channelId)?.channel_type === 'voice') setOpenVoiceChat(channelId)
  setActiveChannel(channelId)
}
