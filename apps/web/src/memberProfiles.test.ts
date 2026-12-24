import { expect, it } from 'vitest'
import type { MemberInfo } from './api'
import { applyProfileFields } from './knownProfiles'
import { withCurrentMembers } from './memberProfiles'

const member = (user_id: string, status = 'offline') => ({ user_id, username: user_id, avatar_url: null, status }) as MemberInfo

it('keeps members online who came online while the list was on the way', async () => {
  applyProfileFields('max', { status: 'online' })
  const detail = await withCurrentMembers(async () => {
    applyProfileFields('luna', { status: 'online', status_message: null })
    applyProfileFields('luna', { username: 'Luna', status: undefined })
    return { id: 's1', members: [member('luna'), member('max')] }
  })
  expect(detail.members[0]).toMatchObject({ username: 'Luna', status: 'online' })
  // Known before the request: the list is newer.
  expect(detail.members[1]).toEqual(member('max'))
})

it('returns the list as it came when nothing changed', async () => {
  const detail = { members: [member('luna')] }
  expect(await withCurrentMembers(async () => detail)).toBe(detail)
})
