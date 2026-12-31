import { expect, test, type Page } from '@playwright/test'
import type { ServerRole } from '../src/api'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

const ROLES: ServerRole[] = [
  { id: 'r1', name: 'Moderator', color: '#8b7bf0', position: 0, permissions: 0b1001_0011_0000 },
  { id: 'r2', name: 'Organizer', color: '#5fd0a5', position: 1, permissions: 0b11_0100_1000 },
  { id: 'r3', name: 'Streamer', color: '#6ea8ff', position: 2, permissions: 1 << 13 },
  { id: 'r4', name: 'Regular', color: '#f0b35f', position: 3, permissions: 0 },
]

async function openRoles(page: Page, roles: ServerRole[], held: string[]) {
  const server = buildCoreServer()
  const members = buildCoreMembers()
  members[1].server_joined_at = '2026-12-01T10:00:00Z'
  await installMockCoreApi(page, createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: members },
    serverRolesByServerId: { [server.id]: roles },
  }))
  const saved: string[][] = []
  await page.route(`**/api/servers/${server.id}/members/friend-01/roles`, async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: held })
    saved.push((route.request().postDataJSON() as { role_ids: string[] }).role_ids)
    return route.fulfill({ json: {} })
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/servers')
  await page.getByRole('button', { name: 'View profile for Friend 01' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Manage roles' }).click()
  return { dialog: page.getByRole('dialog', { name: 'Manage roles' }), saved }
}

test('shows what each role can do and the color the name will get, then saves', async ({ page }) => {
  const { dialog, saved } = await openRoles(page, ROLES, ['r2', 'r4'])
  await expect(dialog.getByText('2 of 4')).toBeVisible()
  await expect(dialog.getByText('Can kick members, ban members and 2 more')).toBeVisible()
  const name = dialog.locator('.person-card strong')
  await expect(name).toHaveCSS('color', 'rgb(95, 208, 165)')

  await dialog.getByRole('switch', { name: 'Moderator' }).click()
  await expect(dialog.getByText('Friend 01\'s name will show in the color of Moderator.')).toBeVisible()
  await expect(name).not.toHaveCSS('color', 'rgb(95, 208, 165)')

  // The whole window stays inside a phone screen, also with many roles.
  await page.setViewportSize({ width: 390, height: 640 })
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)

  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  expect(saved).toEqual([['r2', 'r4', 'r1']])
})

test('leads to the roles of the server when there are none', async ({ page }) => {
  const { dialog } = await openRoles(page, [], [])
  await dialog.getByRole('button', { name: 'Create role' }).click()
  await expect(page.getByRole('dialog', { name: 'Server settings' }).getByRole('heading', { name: 'Roles' }).first()).toBeVisible()
})
