import { create } from 'zustand'
import { blockApi } from '../api/blocks'
import type { AuthToken, BlockedUser } from '../api/contracts'
import { forgetOnSignOut } from '../localSessionData'
import { setBlockedVoices } from '../webrtc/remotePlaybackVolume'

const STORAGE_KEY = 'voxpery-blocked-people'

interface BlocksState {
  /** Newest first, as the server lists them. */
  people: BlockedUser[]
  ids: ReadonlySet<string>
}

const NOBODY: BlocksState = { people: [], ids: new Set() }

function stateOf(people: BlockedUser[]): BlocksState {
  return people.length === 0 ? NOBODY : { people, ids: new Set(people.map((person) => person.id)) }
}

/** The last list, so that nothing of a blocked person shows while the new one is on its way. */
function remembered(): BlocksState {
  try {
    const people: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return stateOf(Array.isArray(people) ? people.filter((person): person is BlockedUser => typeof person?.id === 'string') : [])
  } catch {
    return NOBODY
  }
}

/** The people the user blocked. The server decides who reaches whom; this decides what shows. */
export const useBlocksStore = create<BlocksState>()(remembered)
setBlockedVoices(useBlocksStore.getState().ids)

function setBlockedPeople(people: BlockedUser[]) {
  const next = stateOf(people)
  useBlocksStore.setState(next, true)
  setBlockedVoices(next.ids)
  try {
    if (people.length === 0) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(people))
  } catch { /* Storage may be unavailable; the list then comes with the next answer. */ }
}

forgetOnSignOut(() => setBlockedPeople([]))

/** Loads the list; tells whether someone was blocked or unblocked since the last one. */
export async function syncBlocks(token: AuthToken): Promise<boolean> {
  const before = useBlocksStore.getState().ids
  const people = await blockApi.list(token)
  setBlockedPeople(people)
  return people.length !== before.size || people.some((person) => !before.has(person.id))
}

export async function blockPerson(person: Pick<BlockedUser, 'id' | 'username' | 'avatar_url'>, token: AuthToken) {
  await blockApi.block(person.id, token)
  const others = useBlocksStore.getState().people.filter((entry) => entry.id !== person.id)
  setBlockedPeople([{ ...person, blocked_at: new Date().toISOString() }, ...others])
}

export async function unblockPerson(userId: string, token: AuthToken) {
  await blockApi.unblock(userId, token)
  setBlockedPeople(useBlocksStore.getState().people.filter((entry) => entry.id !== userId))
}

export function useIsBlocked(userId: string | null | undefined): boolean {
  return useBlocksStore((state) => !!userId && state.ids.has(userId))
}

export function isBlocked(userId: string | null | undefined): boolean {
  return !!userId && useBlocksStore.getState().ids.has(userId)
}
