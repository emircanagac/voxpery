import { expect, test, type Page } from '@playwright/test'
import {
  buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, buildServerMessage, createMockCoreState, dropMockSocketServer,
  installMockCoreApi, restoreMockSocketServer, waitForApp,
} from './mock-core-api'

const server = buildCoreServer()
const channels = buildCoreChannels(server.id)
const general = channels[0]
const peer = buildFriends(1)[0]
const dm = {
  id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', peer_id: peer.id, peer_username: peer.username, peer_avatar_url: null, peer_status: 'online', last_message_at: '2026-01-15T10:00:00.000Z',
  unread_count: 0, pinned_at: null, is_pinned: false,
}
const results = (channelId: string) => Array.from({ length: 40 }, (_, index) => buildServerMessage(channelId, `needle ${index}`, { id: `needle-${channelId}-${index}` }))

async function open(page: Page, path: string, size: { width: number; height: number }) {
  const state = createMockCoreState({
    servers: [server], channelsByServerId: { [server.id]: channels }, membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: { [general.id]: results(general.id) }, friends: buildFriends(3),
    dmChannels: [dm], dmMessagesByChannelId: { [dm.id]: results(dm.id).slice(0, 3) },
  })
  await installMockCoreApi(page, state)
  await page.route('**/api/users/*/mutuals', (route) => route.fulfill({ json: { server_ids: [server.id], friend_ids: ['friend-02', 'friend-03'] } }))
  await page.setViewportSize(size)
  await page.goto(path)
  await waitForApp(page)
  return state
}

async function search(page: Page) {
  await page.getByRole('button', { name: 'Search in conversation', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search messages', exact: true }).fill('needle')
  await expect(page.locator('.chat-search-panel')).toBeVisible()
}

async function openDirectMessage(page: Page) {
  await open(page, '/social', { width: 1366, height: 768 })
  await pickDirectMessage(page)
}

async function pickDirectMessage(page: Page) {
  await page.locator('.home-sidebar, .social-sidebar, aside').getByText(peer.username, { exact: true }).first().click()
  await expect(page.locator('.message', { hasText: 'needle 1' })).toBeVisible()
}

/** Whether a click on the middle of the last result reaches it. */
async function lastResultIsOnTop(page: Page) {
  const last = page.locator('.chat-search-panel button', { hasText: 'needle' }).last()
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport({ ratio: 0.95 })
  return last.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 6))
  })
}

test('the last search result stays clear of the call bar', async ({ page }) => {
  await open(page, '/servers', { width: 1366, height: 768 })
  await search(page)
  expect(await lastResultIsOnTop(page)).toBe(true)
})

test('the last search result stays clear of the message box on a phone', async ({ page }) => {
  await open(page, `/servers/${server.id}/${general.id}`, { width: 390, height: 844 })
  await search(page)
  expect(await lastResultIsOnTop(page)).toBe(true)
  await expect(page.locator('.message-input-wrapper')).toBeHidden()
})

test('the person of a direct message can be hidden and is remembered', async ({ page }) => {
  await openDirectMessage(page)
  const panel = page.getByRole('region', { name: `Profile of ${peer.username}` })
  await expect(panel.getByText('Friend 02, Friend 03')).toBeVisible()
  const chat = page.locator('.chat-area').filter({ visible: true })
  const width = (await chat.boundingBox())!.width
  await page.getByRole('button', { name: 'Hide side panel' }).click()
  await expect(panel).toHaveCount(0)
  expect((await chat.boundingBox())!.width).toBeGreaterThan(width + 150)
  await page.reload()
  await waitForApp(page)
  await pickDirectMessage(page)
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await expect(panel).toBeVisible()
})

test('the profile card of someone in a direct message knows their status', async ({ page }) => {
  await openDirectMessage(page)
  await page.getByRole('button', { name: `View profile for ${peer.username}` }).first().click()
  const card = page.getByRole('dialog', { name: peer.username })
  await expect(card.getByText('Online', { exact: true })).toBeVisible()
  await expect(card.getByText(server.name)).toBeVisible()
})

test('the friends page leaves the connection notice readable', async ({ page }) => {
  await open(page, '/social', { width: 700, height: 700 })
  await dropMockSocketServer(page)
  const notice = page.locator('.connection-banner')
  await expect(notice).toBeVisible({ timeout: 8000 })
  // The panel backgrounds are drawn by pseudo-elements without a box of their own to compare.
  const tops = await page.locator('.unified-content-friends').evaluate((element) => ['::before', '::after']
    .map((pseudo) => getComputedStyle(element, pseudo))
    .filter((style) => style.display !== 'none')
    .map((style) => Number.parseFloat(style.top)))
  const bar = (await notice.boundingBox())!
  expect(tops.length).toBeGreaterThan(0)
  for (const top of tops) expect(top).toBeGreaterThanOrEqual(bar.y + bar.height)
})

test('the connection notice covers no text', async ({ page }) => {
  await open(page, '/servers', { width: 700, height: 700 })
  await dropMockSocketServer(page)
  const notice = page.locator('.connection-banner')
  await expect(notice).toBeVisible({ timeout: 8000 })
  const [bar, header] = [(await notice.boundingBox())!, (await page.locator('.chat-header').filter({ visible: true }).boundingBox())!]
  expect(bar.y + bar.height).toBeLessThanOrEqual(header.y)
  await restoreMockSocketServer(page)
  await page.getByRole('button', { name: 'Try now' }).click()
  await expect(notice).toHaveCount(0)
})

for (const [language, label] of [['en', 'Download desktop app'], ['tr', 'Masaüstü uygulaması']]) {
  test(`the desktop app button shows its whole label at 960 px (${language})`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('voxpery-settings-language', value), language)
    await open(page, '/servers', { width: 960, height: 768 })
    const text = page.locator('.support-dock').getByText(label, { exact: true })
    await expect(text).toBeVisible()
    expect(await text.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
  })
}
