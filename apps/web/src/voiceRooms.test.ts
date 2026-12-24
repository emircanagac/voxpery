import { describe, expect, it } from 'vitest'
import type { Channel, Friend, Server } from './api'
import { canJoinVoice, occupiedVoiceRooms, quietVoiceRoom, type VoiceRoomSource } from './voiceRooms'

const JOINABLE = (1 << 0) | (1 << 10)
const server = (id: string) => ({ id, name: id } as Server)
const voice = (id: string, serverId: string, permissions = JOINABLE) => (
  { id, name: id, server_id: serverId, channel_type: 'voice', my_permissions: permissions } as Channel
)
const friend = (id: string, status = 'online') => ({ id, username: id, status } as Friend)

const source = (overrides: Partial<VoiceRoomSource> = {}): VoiceRoomSource => ({
  servers: [server('one'), server('two'), server('three')],
  channelsByServerId: { one: [voice('a', 'one')], two: [voice('b', 'two')], three: [voice('c', 'three'), voice('d', 'three')] },
  friends: [friend('pal')],
  voiceStates: { u1: 'a', u2: 'b', u3: 'b', u4: 'c', pal: 'c', u5: 'd', u6: 'd', u7: 'd', gone: null },
  mutedServerIds: [],
  ...overrides,
})
const ids = (rooms: { channel: Channel }[]) => rooms.map((room) => room.channel.id)

describe('occupiedVoiceRooms', () => {
  it('puts friends first, then the server on screen, then the fullest channel', () => {
    const rooms = occupiedVoiceRooms(source(), { selfId: 'me', activeServerId: 'one' })
    expect(ids(rooms)).toEqual(['c', 'a', 'd', 'b'])
    expect(rooms[0].userIds).toEqual(['pal', 'u4'])
    expect(ids(occupiedVoiceRooms(source(), { selfId: 'me', activeServerId: null }))).toEqual(['c', 'd', 'b', 'a'])
  })

  it('leaves out muted servers, channels without permission, empty channels and the own presence', () => {
    const rooms = occupiedVoiceRooms(source({
      mutedServerIds: ['one'],
      channelsByServerId: { one: [voice('a', 'one')], two: [voice('b', 'two', 1 << 0)], three: [voice('c', 'three', 1 << 10), voice('d', 'three')] },
      voiceStates: { u1: 'a', u2: 'b', u3: 'c', me: 'd' },
    }), { selfId: 'me', activeServerId: null })
    expect(rooms).toEqual([])
  })

  it('leaves out channels with friends where those are listed beside the page, unless they are all there is', () => {
    const options = { selfId: 'me', activeServerId: null, friendsShownElsewhere: true }
    expect(ids(occupiedVoiceRooms(source(), options))).toEqual(['d', 'b', 'a'])
    expect(ids(occupiedVoiceRooms(source({ voiceStates: { pal: 'c' } }), options))).toEqual(['c'])
  })

  it('does not count a friend who appears offline as a friend in voice', () => {
    expect(occupiedVoiceRooms(source({ friends: [friend('pal', 'invisible')] }), { selfId: 'me', activeServerId: 'one' })[0].channel.id).toBe('a')
  })
})

describe('quietVoiceRoom', () => {
  it('offers the last used channel, else the server on screen, else the first server', () => {
    expect(quietVoiceRoom(source(), { activeServerId: 'two', lastChannelId: 'd' })).toMatchObject({ channel: { id: 'd' }, lastUsed: true })
    expect(quietVoiceRoom(source(), { activeServerId: 'two', lastChannelId: 'deleted' })).toMatchObject({ channel: { id: 'b' }, lastUsed: false })
    expect(quietVoiceRoom(source(), { activeServerId: null, lastChannelId: null })).toMatchObject({ channel: { id: 'a' } })
    expect(quietVoiceRoom(source({ servers: [] }), { activeServerId: null, lastChannelId: 'a' })).toBeNull()
  })
})

it('canJoinVoice needs both seeing and connecting', () => {
  expect(canJoinVoice(voice('a', 'one'))).toBe(true)
  expect(canJoinVoice(voice('a', 'one', 1 << 0))).toBe(false)
  expect(canJoinVoice({ ...voice('a', 'one'), my_permissions: undefined })).toBe(false)
})
