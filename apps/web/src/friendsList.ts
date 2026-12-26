import type { DmChannel, Friend } from './api'
import type { MemberProfileMember } from './components/MemberProfileDialog'

export type FriendsFilter = 'all' | 'online' | 'requests' | 'add'

const friendNameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})

export function normalizePresence(status?: string | null): 'online' | 'dnd' | 'offline' {
  const normalized = (status ?? 'offline').toLowerCase()
  if (normalized === 'online' || normalized === 'dnd') return normalized
  return 'offline'
}

/** A friend as the profile card and the person menu know people. */
export function friendMember(friend: Friend): MemberProfileMember {
  return { user_id: friend.id, username: friend.username, avatar_url: friend.avatar_url, status: friend.status, role: '' }
}

export function isActiveFriend(friend: Pick<Friend, 'status'>): boolean {
  return normalizePresence(friend.status) !== 'offline'
}

function compareFriendNames(a: Pick<Friend, 'id' | 'username'>, b: Pick<Friend, 'id' | 'username'>): number {
  const byName = friendNameCollator.compare(a.username, b.username)
  if (byName !== 0) return byName
  return a.id.localeCompare(b.id)
}

export function compareFriendsForList(a: Friend, b: Friend): number {
  const aActive = isActiveFriend(a)
  const bActive = isActiveFriend(b)
  if (aActive !== bActive) return aActive ? -1 : 1
  return compareFriendNames(a, b)
}

export function getVisibleFriendsForFilter(friends: Friend[], filter: Exclude<FriendsFilter, 'requests' | 'add'>, search = ''): Friend[] {
  const source = filter === 'online' ? friends.filter(isActiveFriend) : friends
  const query = search.trim().toLowerCase()
  return source.filter(friend => !query || friend.username.toLowerCase().includes(query)).sort(compareFriendsForList)
}

function dmActivityTimestamp(channel: DmChannel): number {
  const activityAt = channel.last_message_at ?? channel.created_at
  const timestamp = activityAt ? Date.parse(activityAt) : 0
  return Number.isFinite(timestamp) ? timestamp : 0
}

export function compareDmChannelsForList(a: DmChannel, b: DmChannel): number {
  if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1
  if (a.is_pinned && b.is_pinned) {
    const aPinnedAt = a.pinned_at ? Date.parse(a.pinned_at) : 0
    const bPinnedAt = b.pinned_at ? Date.parse(b.pinned_at) : 0
    const pinnedDiff = bPinnedAt - aPinnedAt
    if (Number.isFinite(pinnedDiff) && pinnedDiff !== 0) return pinnedDiff
    return a.id.localeCompare(b.id)
  }
  const activityDiff = dmActivityTimestamp(b) - dmActivityTimestamp(a)
  if (activityDiff !== 0) return activityDiff
  return a.id.localeCompare(b.id)
}

export function sortDmChannels(channels: DmChannel[]): DmChannel[] {
  return [...channels].sort(compareDmChannelsForList)
}

export function upsertDmChannel(channels: DmChannel[], channel: DmChannel): DmChannel[] {
  return sortDmChannels([channel, ...channels.filter((existing) => existing.id !== channel.id)])
}

export function touchDmChannelActivity(channels: DmChannel[], channelId: string, timestamp: string): DmChannel[] {
  return sortDmChannels(
    channels.map((channel) =>
      channel.id === channelId ? { ...channel, last_message_at: timestamp } : channel,
    ),
  )
}
