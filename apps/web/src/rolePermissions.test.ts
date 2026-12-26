import { describe, expect, it } from 'vitest'
import { PERM_KICK_MEMBERS, PERM_MANAGE_PINS, PERM_MANAGE_SERVER } from './pages/appLayoutModel'
import { isFullAdmin, toggleRolePermission } from './rolePermissions'

describe('toggleRolePermission', () => {
  it('switches one permission without touching the others', () => {
    const pins = toggleRolePermission({ permissions: PERM_KICK_MEMBERS }, PERM_MANAGE_PINS, true)
    expect(pins.permissions).toBe(PERM_KICK_MEMBERS | PERM_MANAGE_PINS)
    expect(toggleRolePermission(pins, PERM_KICK_MEMBERS, false).permissions).toBe(PERM_MANAGE_PINS)
  })

  it('gives everything with full admin and goes back to the earlier choice without it', () => {
    const admin = toggleRolePermission({ permissions: PERM_MANAGE_PINS }, PERM_MANAGE_SERVER, true)
    expect(isFullAdmin(admin.permissions)).toBe(true)
    expect(admin.permissions & PERM_KICK_MEMBERS).not.toBe(0)
    expect(toggleRolePermission(admin, PERM_MANAGE_SERVER, false).permissions).toBe(PERM_MANAGE_PINS)
  })

  it('leaves nothing when full admin of a saved role is switched off', () => {
    const saved = toggleRolePermission({ permissions: 0 }, PERM_MANAGE_SERVER, true).permissions
    expect(toggleRolePermission({ permissions: saved }, PERM_MANAGE_SERVER, false).permissions).toBe(0)
  })
})
