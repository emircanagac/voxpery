import {
  PERM_BAN_MEMBERS, PERM_CONNECT_VOICE, PERM_DEAFEN_MEMBERS, PERM_KICK_MEMBERS, PERM_MANAGE_CHANNELS,
  PERM_MANAGE_MESSAGES, PERM_MANAGE_PINS, PERM_MANAGE_ROLES, PERM_MANAGE_SERVER, PERM_MOVE_MEMBERS,
  PERM_MUTE_MEMBERS, PERM_SEND_MESSAGES, PERM_VIEW_AUDIT_LOG, PERM_VIEW_SERVER,
} from './pages/appLayoutModel'

const FULL_ADMIN = PERM_VIEW_SERVER | PERM_MANAGE_SERVER | PERM_MANAGE_ROLES | PERM_MANAGE_CHANNELS
  | PERM_KICK_MEMBERS | PERM_BAN_MEMBERS | PERM_VIEW_AUDIT_LOG | PERM_SEND_MESSAGES | PERM_MANAGE_MESSAGES
  | PERM_MANAGE_PINS | PERM_CONNECT_VOICE | PERM_MUTE_MEMBERS | PERM_DEAFEN_MEMBERS | PERM_MOVE_MEMBERS

export interface RoleGrants {
  permissions: number
  /** What the role had before Full admin was switched on in this edit, to go back to. */
  beforeAdmin?: number
}

export const isFullAdmin = (permissions: number) => (permissions & PERM_MANAGE_SERVER) !== 0

export function toggleRolePermission(grants: RoleGrants, permission: number, on: boolean): RoleGrants {
  if (permission === PERM_MANAGE_SERVER) {
    return on
      ? { permissions: grants.permissions | FULL_ADMIN, beforeAdmin: grants.permissions }
      : { permissions: grants.beforeAdmin ?? grants.permissions & ~FULL_ADMIN }
  }
  return { ...grants, permissions: on ? grants.permissions | permission : grants.permissions & ~permission }
}
