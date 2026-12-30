import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

async function openOnPhone(page: Page, path = '/servers') {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  await installMockCoreApi(page, createMockCoreState({
    incomingRequests: [],
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: { [general.id]: Array.from({ length: 40 }, (_, index) => buildServerMessage(general.id, `Message ${index}`, { id: `message-${index}` })) },
    dmChannels: [{ id: 'dm-ready', peer_id: 'friend-01', peer_username: 'Friend 01', peer_avatar_url: null, peer_status: 'online', unread_count: 4, last_message_at: null, pinned_at: null, is_pinned: false }],
  }))
  await page.goto(path)
}

/** The top bar, the servers and the account dock: everything that belongs to the list. */
const listParts = (page: Page) => page.locator('.shell-topbar, .unified-sidebar, .left-bottom-panel')

async function expectFullScreen(page: Page) {
  for (const part of await listParts(page).all()) await expect(part).toBeHidden()
  const { width, height } = page.viewportSize()!
  const chat = (await page.locator('.chat-area:visible').boundingBox())!
  expect(chat).toEqual({ x: 0, y: 0, width, height })
  const input = (await page.locator('.message-input-wrapper:visible').boundingBox())!
  expect(input.y + input.height).toBeLessThanOrEqual(height)
  expect(input.y + input.height).toBeGreaterThan(height - 24)
}

test.describe('conversations on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 } })

  test('a channel fills the screen; its back button leads to the list and counts what is unread', { tag: '@core' }, async ({ page }) => {
    await openOnPhone(page)
    await expect(page.getByText('Message 39', { exact: true })).toBeVisible()
    await expectFullScreen(page)
    const back = page.getByRole('button', { name: 'Open channel list', exact: true })
    await expect(back).toHaveAccessibleDescription('4 unread')

    await back.tap()
    for (const part of await listParts(page).all()) await expect(part).toBeVisible()
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeInViewport({ ratio: 1 })
    await expect(page.getByTitle('Search people, servers and channels')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.chat-area:visible')).toHaveCount(0)

    // The direct messages are one tap away, and open the same way.
    await page.getByRole('link', { name: 'Social', exact: true }).tap()
    await page.getByRole('button', { name: 'Open DM with Friend 01', exact: true }).tap()
    await expect(page.getByRole('textbox', { name: 'Message @Friend 01' })).toBeVisible()
    await expectFullScreen(page)
    await expect(page.getByRole('button', { name: 'Open direct messages', exact: true })).not.toHaveAccessibleDescription(/unread/)
  })

  test('the back button and the edge swipe of the phone lead to the list too', async ({ page }) => {
    await openOnPhone(page)
    await expect(page.getByText('Message 39', { exact: true })).toBeVisible()
    await page.goBack()
    const announcements = page.getByRole('button', { name: 'Text channel announcements', exact: true })
    await expect(announcements).toBeVisible()
    await announcements.tap()
    await expect(page.getByRole('textbox', { name: 'Message #announcements' })).toBeVisible()
    await expectFullScreen(page)
    await page.goBack()
    await expect(announcements).toBeVisible()
    await expect(page).toHaveURL(/\/servers/)

    await page.getByRole('link', { name: 'Social', exact: true }).tap()
    const openDm = page.getByRole('button', { name: 'Open DM with Friend 01', exact: true })
    await openDm.tap()
    await expect(page.getByRole('textbox', { name: 'Message @Friend 01' })).toBeVisible()
    // The step back gets its place in the history right after the conversation shows.
    await expect.poll(() => page.evaluate(() => (history.state as { voxperyLayer?: number }).voxperyLayer)).toBe(1)
    await page.goBack()
    await expect(openDm).toBeVisible()
    // One more leaves the conversation for good instead of opening it again.
    await page.goBack()
    await expect(page).toHaveURL(/\/social$/)
    await expect(openDm).toBeVisible()
  })

  test('the message box stays on screen when the keyboard takes half of it', async ({ page }) => {
    await openOnPhone(page)
    await expect(page.getByText('Message 39', { exact: true })).toBeVisible()
    // Without this the keyboard of Android lies over the page instead of making it smaller.
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /interactive-widget=resizes-content/)
    await page.locator('.message-input').tap()
    await page.setViewportSize({ width: 360, height: 400 })
    await expect(page.locator('.message-input')).toBeFocused()
    await expectFullScreen(page)
    await expect(page.getByText('Message 39', { exact: true })).toBeInViewport()
  })

  test('the welcome guide is one line that opens', async ({ page }) => {
    await openOnPhone(page)
    const guide = page.locator('.server-welcome-guide')
    await expect(guide).toBeVisible()
    expect((await guide.boundingBox())!.height).toBeLessThanOrEqual(48)
    await guide.tap({ position: { x: 40, y: 20 } })
    await expect(guide.getByRole('button', { name: 'Open channel general' })).toBeVisible()
    await guide.getByRole('button', { name: 'Hide guide' }).tap()
    await expect(guide.getByRole('button', { name: 'Open channel general' })).toBeHidden()
  })
})

test.describe('a 390 px phone in Turkish', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, locale: 'tr-TR' })

  test('the button of a message is wide enough for a finger and covers no text', async ({ page }) => {
    await openOnPhone(page)
    const buttons = page.locator('.message-inline-actions-mobile-trigger')
    await expect(buttons.last()).toBeVisible()
    const boxes = await buttons.evaluateAll((all) => all.slice(-6).map((button) => {
      const { top, bottom, width, height } = button.getBoundingClientRect()
      return { top, bottom, width, height }
    }))
    for (const [index, box] of boxes.entries()) {
      expect([box.width, box.height]).toEqual([40, 32])
      if (index > 0) expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1].bottom)
    }
  })

  test('the three statuses share one row and show their whole names', async ({ page }) => {
    await openOnPhone(page)
    await page.getByRole('button', { name: 'Kanal listesini aç', exact: true }).tap()
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).tap()
    await page.getByRole('button', { name: 'Profil', exact: true }).tap()
    const statuses = page.getByRole('radiogroup', { name: 'Durum belirle' }).getByRole('radio')
    await expect(statuses).toHaveText(['Çevrimiçi', 'Rahatsız Etmeyin', 'Görünmez'])
    const shown = await statuses.evaluateAll((all) => all.map((status) => ({
      top: status.getBoundingClientRect().top, cut: status.scrollWidth > status.clientWidth,
    })))
    expect(new Set(shown.map(({ top }) => top)).size).toBe(1)
    expect(shown.some(({ cut }) => cut)).toBe(false)
  })
})
