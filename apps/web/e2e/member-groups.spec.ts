import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

async function deliver(page: Page, event: { type: string; data: Record<string, unknown> }) {
  await page.evaluate(async (payload) => {
    const { useSocketStore } = await import('/src/stores/socket.ts')
    const socket = useSocketStore.getState().socket
    if (!socket?.onmessage) throw new Error('Application socket is not ready')
    socket.onmessage.call(socket, new MessageEvent('message', { data: JSON.stringify(payload) }))
  }, event)
}

const headings = (page: Page) => page.locator('.member-sidebar:not(.member-sidebar--sheet) .member-category').allTextContents()

test('groups online members by role and follows role and status changes live', { tag: '@core' }, async ({ page }) => {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const members = [
    ...buildCoreMembers(),
    { user_id: 'mod-1', username: 'Mira', avatar_url: null, role: 'member', status: 'online', role_color: '#22c55e', roles: ['Moderator'], highest_role_position: 1 },
    { user_id: 'away-1', username: 'Oskar', avatar_url: null, role: 'member', status: 'offline', role_color: '#22c55e', roles: ['Moderator'], highest_role_position: 1 },
  ]
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: members },
  })
  await installMockCoreApi(page, state)
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/servers')

  const sidebar = page.locator('.member-sidebar:not(.member-sidebar--sheet)')
  await expect(sidebar.getByText('Mira')).toBeVisible()
  await expect.poll(() => headings(page)).toEqual(['OWNER — 1', 'MODERATOR — 1', 'ONLINE — 1', 'OFFLINE — 1'])
  // Names take the color of their role.
  await expect(sidebar.locator('.member-name', { hasText: 'Mira' })).toHaveCSS('color', 'rgb(34, 197, 94)')

  // A new role for Friend 01 moves them under it.
  state.membersByServerId[server.id] = members.map((entry) => entry.user_id === 'friend-01'
    ? { ...entry, roles: ['Moderator'], highest_role_position: 1, role_color: '#22c55e' }
    : entry)
  await deliver(page, { type: 'MemberRoleUpdated', data: { server_id: server.id, user_id: 'friend-01' } })
  await expect.poll(() => headings(page)).toEqual(['OWNER — 1', 'MODERATOR — 2', 'OFFLINE — 1'])

  // Going offline moves them into the one offline section, whatever their role.
  await deliver(page, { type: 'PresenceUpdate', data: { user_id: 'mod-1', status: 'offline' } })
  await expect.poll(() => headings(page)).toEqual(['OWNER — 1', 'MODERATOR — 1', 'OFFLINE — 2'])
})
