import { create } from 'zustand'
import type { MemberProfileMember } from '../components/MemberProfileDialog'
import type { MenuAnchor } from '../useViewportMenu'

/** Where a person was met: their options depend on it. */
export interface PersonPlace {
  /** The server whose member they are here; null in direct messages and among friends. */
  serverId: string | null
  /** Already in the direct message with them. */
  inDm?: boolean
  /** Opened from their row or picture in a voice channel. */
  inVoice?: boolean
  /** A friend request between them is waiting for an answer. */
  requestPending?: boolean
}

export interface PersonTarget extends PersonPlace {
  member: MemberProfileMember
}

/** What the viewer may do in the open server. */
export interface ServerPermissions {
  serverId: string
  kick: boolean
  ban: boolean
  timeout: boolean
  mute: boolean
  deafen: boolean
  move: boolean
  disconnect: boolean
  report: (member: { user_id: string; username: string }) => void
}

/** The viewer's own call on this device, as the call bar runs it. */
export interface OwnVoice {
  channelId: string
  muted: boolean
  deafened: boolean
  muteLocked: boolean
  deafenLocked: boolean
  cameraOn: boolean
  toggleMute: () => void
  toggleDeafen: () => void
  toggleCamera: () => void
  leave: () => void
}

interface PeopleState {
  menu: (PersonTarget & { anchor: MenuAnchor }) | null
  profile: (PersonTarget & { focusNote?: boolean }) | null
  server: ServerPermissions | null
  ownVoice: OwnVoice | null
  openPersonMenu: (member: MemberProfileMember, place: PersonPlace, anchor: MenuAnchor) => void
  closePersonMenu: () => void
  openProfile: (member: MemberProfileMember, place: PersonPlace, focusNote?: boolean) => void
  closeProfile: () => void
}

/** The person menu and the profile card, opened from any place that shows a name; drawn once by PeopleHost. */
export const usePeopleStore = create<PeopleState>()((set) => ({
  menu: null,
  profile: null,
  server: null,
  ownVoice: null,
  openPersonMenu: (member, place, anchor) => set((state) => (
    // A second press on the button that opened the menu closes it.
    anchor.toggles && state.menu?.anchor.trigger === anchor.trigger ? { menu: null } : { menu: { member, ...place, anchor } }
  )),
  closePersonMenu: () => set({ menu: null }),
  openProfile: (member, place, focusNote) => set({ profile: { member, ...place, focusNote } }),
  closeProfile: () => set({ profile: null }),
}))

export const { openPersonMenu, openProfile } = usePeopleStore.getState()

/** Friends lists and direct messages belong to no server. */
export const FRIENDS_PLACE: PersonPlace = { serverId: null }
