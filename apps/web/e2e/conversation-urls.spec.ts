import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const UNKNOWN = '99999999-9999-4999-8999-999999999999'

function urlState() {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  const announcements = channels.find((channel) => channel.name === 'announcements')!
  const messages = Array.from({ length: 60 }, (_, index) => buildServerMessage(general.id, `Line ${index}`, {
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`,
    created_at: new Date(Date.UTC(2026, 10, 28, 10, index)).toISOString(),
  }))
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: { [general.id]: messages, [announcements.id]: [] },
  })
  return { state, server, general, announcements, target: messages[3] }
}

test.describe('channel and message addresses', () => {
  test.use({ viewport: { width: 1366, height: 768 } })

  test('the address follows the open channel and Back returns to the previous one', { tag: '@core' }, async ({ page }) => {
    const { state, server, general, announcements } = urlState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await expect(page).toHaveURL(new RegExp(`/servers/${server.id}/${general.id}$`))
    await page.getByRole('button', { name: 'Text channel announcements', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/servers/${server.id}/${announcements.id}$`))
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/servers/${server.id}/${general.id}$`))
    await expect(page.locator('.chat-header .channel-title')).toHaveText('general')
    await page.goForward()
    await expect(page.locator('.chat-header .channel-title')).toHaveText('announcements')
  })

  test('a message address opens the message highlighted, also after a reload', { tag: '@core' }, async ({ page }) => {
    const { state, server, general, target } = urlState()
    await installMockCoreApi(page, state)
    await page.goto(`/servers/${server.id}/${general.id}/${target.id}`)
    const row = page.locator(`[data-message-id="${target.id}"]`)
    await expect(row).toBeInViewport()
    await expect(row.locator('.message-highlight-jump')).toHaveCount(1)
    await page.reload()
    await expect(page.locator(`[data-message-id="${target.id}"]`)).toBeInViewport()
    await expect(page.locator(`[data-message-id="${target.id}"] .message-highlight-jump`)).toHaveCount(1)
  })

  test('an address the user cannot open says so and returns to the last channel', { tag: '@core' }, async ({ page }) => {
    const { state, server, general } = urlState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await expect(page).toHaveURL(new RegExp(`/servers/${server.id}/${general.id}$`))

    await page.goto(`/servers/${server.id}/${UNKNOWN}`)
    await expect(page.getByText('Channel not available')).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/servers/${server.id}/${general.id}$`))
    await expect(page.locator('.chat-header .channel-title')).toHaveText('general')

    await page.goto(`/servers/${UNKNOWN}/${UNKNOWN}`)
    await expect(page.getByText('Channel not available').first()).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/servers/${server.id}/[A-Za-z0-9_-]+$`))
  })
})
