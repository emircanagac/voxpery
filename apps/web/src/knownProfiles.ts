import type { MemberInfo } from './api'
import { rememberProfileFields, type ProfileFields } from './memberProfiles'
import type { StatusMessage } from './types'
import { useAppStore } from './stores/app'


type AppState = ReturnType<typeof useAppStore.getState>

/** A status message arrives as a new object with every event; the same content is no change. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  const [left, right] = [a, b] as Array<StatusMessage | null | undefined>
  if (left == null || right == null) return false
  return typeof left === 'object' && typeof right === 'object'
    && left.text === right.text && left.expires_at === right.expires_at
}

/** Returns the same list when `userId` is not in it or nothing changes, so nothing is drawn again. */
function patchList<T extends object>(list: T[], isUser: (entry: T) => boolean, patch: NoInfer<Partial<T>>): T[] {
  let changed = false
  const next = list.map((entry) => {
    if (!isUser(entry)) return entry
    const keys = Object.keys(patch) as Array<keyof T>
    if (keys.every((key) => sameValue(entry[key], patch[key]))) return entry
    changed = true
    return { ...entry, ...patch }
  })
  return changed ? next : list
}

const defined = <T extends object>(fields: T) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>

/**
 * Applies a user's changed profile fields to every copy of them: the open server's members, cached
 * member lists, friends and direct messages. Fields left `undefined` stay as they are.
 */
export function applyProfileFields(userId: string, fields: ProfileFields): void {
  const store = useAppStore.getState()
  const member = defined(fields)
  rememberProfileFields(userId, member)
  const members = patchList(store.members ?? [], (entry) => entry.user_id === userId, member)
  if (members !== store.members) store.setMembers(members)

  Object.entries(store.membersByServerId ?? {}).forEach(([serverId, cached]) => {
    const next = patchList(cached, (entry) => entry.user_id === userId, member)
    if (next !== cached) store.setMembersForServer(serverId, next)
  })

  const contact = defined({
    username: fields.username,
    avatar_url: fields.avatar_url,
    banner_url: fields.banner_url,
    status: fields.status,
    status_message: fields.status_message,
  })
  const friends = patchList(store.friends ?? [], (friend) => friend.id === userId, contact)
  if (friends !== store.friends) store.setFriends(friends)

  const peer = defined({
    peer_username: fields.username,
    peer_avatar_url: fields.avatar_url,
    peer_banner_url: fields.banner_url,
    peer_status: fields.status,
    peer_status_message: fields.status_message,
    peer_about_me: fields.about_me,
  })
  let channels = patchList(store.dmChannels ?? [], (channel) => channel.peer_id === userId, peer)
  if (channels.some((channel) => channel.members?.some((entry) => entry.id === userId))) {
    channels = channels.map((channel) => {
      if (!channel.members) return channel
      const groupMembers = patchList(channel.members, (entry) => entry.id === userId, contact)
      return groupMembers === channel.members ? channel : { ...channel, members: groupMembers }
    })
  }
  if (channels !== store.dmChannels) store.setDmChannels(channels)
}

type KnownPerson = Pick<MemberInfo, 'banner_url' | 'status_message'> & { status?: string | null }

/** Someone in the member, friend or direct message lists; `undefined` when not known. */
function knownPerson(state: AppState, userId: string): KnownPerson | undefined {
  const person = state.members?.find((entry) => entry.user_id === userId)
    ?? state.friends?.find((entry) => entry.id === userId)
  if (person) return person
  const channel = state.dmChannels?.find((entry) => entry.peer_id === userId)
  if (channel) return { banner_url: channel.peer_banner_url, status_message: channel.peer_status_message, status: channel.peer_status }
  for (const group of state.dmChannels ?? []) {
    const found = group.members?.find((entry) => entry.id === userId)
    if (found) return found
  }
  return undefined
}

/** The one-to-one DM with a user, which carries their profile details. */
export const knownDmPeer = (state: AppState, userId: string) =>
  state.dmChannels?.find((channel) => !channel.is_group && channel.peer_id === userId)

export const knownBannerUrl = (state: AppState, userId: string) => knownPerson(state, userId)?.banner_url
export const knownStatus = (state: AppState, userId: string) => knownPerson(state, userId)?.status
export const knownStatusMessage = (state: AppState, userId: string) => knownPerson(state, userId)?.status_message
