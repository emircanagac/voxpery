import type { Channel, Friend, Server } from './api'
import { isActiveFriend } from './friendsList'

const VIEW_SERVER = 1 << 0
const CONNECT_VOICE = 1 << 10
const LAST_VOICE_CHANNEL_KEY_PREFIX = 'voxpery-last-voice-channel:'

export interface VoiceRoomSource {
  servers: Server[]
  channelsByServerId: Record<string, Channel[]>
  friends: Friend[]
  voiceStates: Record<string, string | null>
  mutedServerIds: string[]
}

export interface VoiceRoom {
  server: Server
  channel: Channel
  /** Who is in voice there, friends first. */
  userIds: string[]
  hasFriend: boolean
}

export function canJoinVoice(channel: Channel): boolean {
  const permissions = channel.my_permissions ?? 0
  return channel.channel_type === 'voice' && !!(permissions & VIEW_SERVER) && !!(permissions & CONNECT_VOICE)
}

/** The voice channels the user may join, in the order of the server and channel lists. */
function joinableRooms(source: VoiceRoomSource): VoiceRoom[] {
  return source.servers
    .filter((server) => !source.mutedServerIds.includes(server.id))
    .flatMap((server) => (source.channelsByServerId[server.id] ?? [])
      .filter(canJoinVoice)
      .map((channel) => ({ server, channel, userIds: [], hasFriend: false })))
}

/**
 * The voice channels with people in them: first those with friends, then those of the server on
 * screen, then the fullest. With `friendsShownElsewhere` the channels with friends are left out,
 * unless there are no others.
 */
export function occupiedVoiceRooms(
  source: VoiceRoomSource,
  { selfId, activeServerId, friendsShownElsewhere = false }: {
    selfId: string | null
    activeServerId: string | null
    friendsShownElsewhere?: boolean
  },
): VoiceRoom[] {
  const friendIds = new Set(source.friends.filter(isActiveFriend).map((friend) => friend.id))
  const rooms = new Map(joinableRooms(source).map((room) => [room.channel.id, room]))
  for (const [userId, channelId] of Object.entries(source.voiceStates)) {
    const room = channelId && userId !== selfId ? rooms.get(channelId) : undefined
    if (!room) continue
    if (friendIds.has(userId)) {
      room.userIds.unshift(userId)
      room.hasFriend = true
    } else {
      room.userIds.push(userId)
    }
  }
  const occupied = [...rooms.values()].filter((room) => room.userIds.length > 0)
  const others = friendsShownElsewhere ? occupied.filter((room) => !room.hasFriend) : occupied
  // The sort is stable, so channels that are equal here keep the order of the lists.
  return (others.length > 0 ? others : occupied).sort((a, b) => (
    Number(b.hasFriend) - Number(a.hasFriend)
    || Number(b.server.id === activeServerId) - Number(a.server.id === activeServerId)
    || b.userIds.length - a.userIds.length
  ))
}

/** The channel to offer while nobody is in voice: the last one used, else the first at hand. */
export function quietVoiceRoom(
  source: VoiceRoomSource,
  { activeServerId, lastChannelId }: { activeServerId: string | null; lastChannelId: string | null },
): (VoiceRoom & { lastUsed: boolean }) | null {
  const rooms = joinableRooms(source)
  const last = rooms.find((room) => room.channel.id === lastChannelId)
  const room = last ?? rooms.find((candidate) => candidate.server.id === activeServerId) ?? rooms[0]
  return room ? { ...room, lastUsed: !!last } : null
}

export function readLastVoiceChannelId(userId: string): string | null {
  try {
    return localStorage.getItem(LAST_VOICE_CHANNEL_KEY_PREFIX + userId)
  } catch {
    return null
  }
}

export function rememberLastVoiceChannelId(userId: string, channelId: string): void {
  try {
    localStorage.setItem(LAST_VOICE_CHANNEL_KEY_PREFIX + userId, channelId)
  } catch {
    // Without storage the first channel at hand is offered instead.
  }
}
