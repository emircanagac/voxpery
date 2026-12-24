import { beforeEach, describe, expect, it } from 'vitest'
import type { DmChannel, MemberInfo } from './api'
import { applyProfileFields, knownBannerUrl, knownStatusMessage } from './knownProfiles'
import { useAppStore } from './stores/app'

const member = (user_id: string) => ({ user_id, username: user_id, avatar_url: null, status: 'online' }) as MemberInfo
const banner = (userId: string) => knownBannerUrl(useAppStore.getState(), userId)

describe('known profiles', () => {
  beforeEach(() => {
    useAppStore.setState({
      members: [member('ada'), member('bo')],
      membersByServerId: { s1: [member('ada')], s2: [member('bo')] },
      friends: [{ id: 'ada', username: 'ada', avatar_url: null, status: 'online' }],
      dmChannels: [
        { id: 'd1', peer_id: 'ada', peer_username: 'ada', peer_avatar_url: null, peer_status: 'online' },
        { id: 'g1', peer_id: 'nil', is_group: true, members: [{ id: 'cy', username: 'cy', avatar_url: null, status: 'online' }] },
      ] as DmChannel[],
    })
  })

  it('updates every copy of a person and leaves the rest alone', () => {
    const before = useAppStore.getState()
    applyProfileFields('ada', { username: 'Ada', banner_url: '/b', about_me: 'Hi', status: 'dnd' })
    const after = useAppStore.getState()
    expect(after.members[0]).toMatchObject({ username: 'Ada', banner_url: '/b', status: 'dnd' })
    expect(after.members[1]).toBe(before.members[1])
    expect(after.membersByServerId.s1[0].username).toBe('Ada')
    expect(after.membersByServerId.s2).toBe(before.membersByServerId.s2)
    expect(after.friends[0]).toMatchObject({ username: 'Ada', banner_url: '/b', status: 'dnd' })
    expect(after.dmChannels[0]).toMatchObject({ peer_username: 'Ada', peer_banner_url: '/b', peer_about_me: 'Hi', peer_status: 'dnd', peer_avatar_url: null })
  })

  it('does not touch the store when nothing changes', () => {
    const before = useAppStore.getState()
    applyProfileFields('ada', { status: 'online', username: undefined })
    applyProfileFields('nobody', { status: 'online' })
    const after = useAppStore.getState()
    expect(after.members).toBe(before.members)
    expect(after.friends).toBe(before.friends)
    expect(after.dmChannels).toBe(before.dmChannels)
  })

  it('updates a status message and ignores an unchanged one', () => {
    const message = { text: 'In a match', expires_at: null }
    applyProfileFields('ada', { status_message: message })
    const before = useAppStore.getState()
    expect(before.members[0].status_message).toBe(message)
    expect(before.friends[0].status_message).toBe(message)
    expect(before.dmChannels[0].peer_status_message).toBe(message)
    expect(knownStatusMessage(before, 'ada')).toBe(message)
    applyProfileFields('ada', { status_message: { ...message } })
    expect(useAppStore.getState().members).toBe(before.members)
    applyProfileFields('ada', { status_message: null })
    expect(useAppStore.getState().friends[0].status_message).toBeNull()
  })

  it('finds a banner in the lists, group members included', () => {
    applyProfileFields('cy', { banner_url: '/c' })
    applyProfileFields('bo', { banner_url: null })
    expect(banner('cy')).toBe('/c')
    expect(banner('bo')).toBeNull()
    expect(banner('nobody')).toBeUndefined()
  })
})
