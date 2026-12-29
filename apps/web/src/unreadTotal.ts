import type { useAppStore } from './stores/app'

/** Everything that waits for the user, as the window's title counts it: muted places count only mentions, or nothing. */
export function unreadTotal(state: ReturnType<typeof useAppStore.getState>): number {
  let total = state.friendRequests.incoming.length + state.ownershipOffers.length
  for (const channel of state.dmChannels) {
    if (!state.mutedDmChannelIds.includes(channel.id)) total += state.dmUnread[channel.id] ?? 0
  }
  for (const server of state.servers) {
    if (state.mutedServerIds.includes(server.id)) continue
    for (const channel of state.channelsByServerId[server.id] ?? []) {
      const counts = state.mutedChannelIds.includes(channel.id) ? state.serverMentionsByChannel : state.serverUnreadByChannel
      total += counts[channel.id] ?? 0
    }
  }
  return total
}
