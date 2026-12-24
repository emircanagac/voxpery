import type { MemberInfo } from './api'

/** The public profile fields that lists keep a copy of. */
export type ProfileFields = Partial<Pick<MemberInfo, 'username' | 'avatar_url' | 'banner_url' | 'about_me' | 'status' | 'status_message'>>

const MAX_REMEMBERED_CHANGES = 500
/** Presence and profile changes received in this tab, oldest first, numbered in arrival order. */
const receivedChanges: Array<{ order: number; userId: string; fields: ProfileFields }> = []
let changeCount = 0

export function rememberProfileFields(userId: string, fields: ProfileFields): void {
  changeCount += 1
  receivedChanges.push({ order: changeCount, userId, fields })
  if (receivedChanges.length > MAX_REMEMBERED_CHANGES) receivedChanges.shift()
}

/**
 * Loads a server with its members and applies the changes that arrived while it was on the way.
 * The server may have read the list before them, and a member who just came online must not go
 * back to offline.
 */
export async function withCurrentMembers<T extends { members?: MemberInfo[] }>(load: () => Promise<T>): Promise<T> {
  const requestedAfter = changeCount
  const detail = await load()
  const newer = receivedChanges.filter(({ order }) => order > requestedAfter)
  if (!detail.members || newer.length === 0) return detail
  const patches = new Map<string, ProfileFields>()
  for (const { userId, fields } of newer) patches.set(userId, { ...patches.get(userId), ...fields })
  return {
    ...detail,
    members: detail.members.map((member) => {
      const patch = patches.get(member.user_id)
      return patch ? { ...member, ...patch } : member
    }),
  }
}
