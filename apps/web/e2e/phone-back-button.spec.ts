import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const FRIEND_ID = '10000000-0000-4000-8000-000000000001'

async function openChannel(page: Page) {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  await installMockCoreApi(page, createMockCoreState({
    incomingRequests: [],
    servers: [server],
    friends: [{ ...buildFriends(1)[0], id: FRIEND_ID }],
    dmChannels: [{ id: 'dm-ready', peer_id: FRIEND_ID, peer_username: 'Friend 01', peer_avatar_url: null, peer_status: 'online', unread_count: 0, last_message_at: null, pinned_at: null, is_pinned: false }],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: { [general.id]: [buildServerMessage(general.id, 'Hello there', { id: 'm-1' })] },
  }))
  await page.goto('/servers')
  await expect(page.getByText('Hello there', { exact: true })).toBeVisible()
  // The conversation gets its own step back right after it shows.
  await expect.poll(() => layer(page)).toBe(1)
}

const layer = (page: Page) => page.evaluate(() => (history.state as { voxperyLayer?: number } | null)?.voxperyLayer ?? 0)
const onOverlayEntry = (page: Page) => page.evaluate(() => !!(history.state as { voxperyOverlay?: boolean } | null)?.voxperyOverlay)
const message = (page: Page) => page.locator('[data-message-id="m-1"]')
const messageMenu = (page: Page) => page.getByRole('menu', { name: 'Message actions' })

async function goBack(page: Page) {
  await expect.poll(() => onOverlayEntry(page)).toBe(true)
  await page.goBack()
}

async function openMessageMenu(page: Page) {
  await message(page).getByRole('button', { name: 'More message actions' }).tap()
  await expect(messageMenu(page)).toBeVisible()
}

test.describe('the back button of a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 } })

  test('closes a menu, a picker, a card or a dialog and stays in the conversation', { tag: '@core' }, async ({ page }) => {
    await openChannel(page)
    const list = page.getByRole('button', { name: 'Text channel announcements', exact: true })
    const composer = page.getByRole('textbox', { name: 'Message #general' })

    await openMessageMenu(page)
    await goBack(page)
    await expect(messageMenu(page)).toHaveCount(0)
    await expect(composer).toBeVisible()

    await page.getByRole('button', { name: 'Emoji and GIFs' }).tap()
    const picker = page.getByRole('dialog', { name: 'Emoji and GIFs' })
    await expect(picker).toBeVisible()
    await goBack(page)
    await expect(picker).toHaveCount(0)
    await expect(composer).toBeVisible()

    await message(page).locator('.message-avatar, .avatar').first().tap()
    const card = page.locator('.member-profile-dialog')
    await expect(card).toBeVisible()
    await goBack(page)
    await expect(card).toHaveCount(0)
    await expect(composer).toBeVisible()

    // A dialog that a menu opened takes the menu's place in the history.
    await openMessageMenu(page)
    await messageMenu(page).getByRole('menuitem', { name: 'Delete message…' }).tap()
    const dialog = page.getByRole('dialog', { name: 'Delete this message?' })
    await expect(dialog).toBeVisible()
    await goBack(page)
    await expect(dialog).toHaveCount(0)
    await expect(composer).toBeVisible()
    await expect(list).toBeHidden()

    // Then the button leads to the list as before.
    await expect.poll(() => onOverlayEntry(page)).toBe(false)
    await page.goBack()
    await expect(list).toBeVisible()
  })

  test('has nothing left to close when a menu was closed another way', async ({ page }) => {
    await openChannel(page)
    await openMessageMenu(page)
    await expect.poll(() => onOverlayEntry(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(messageMenu(page)).toHaveCount(0)
    await expect.poll(() => onOverlayEntry(page)).toBe(false)
    expect(await layer(page)).toBe(1)
    await page.goBack()
    await expect(page.getByRole('button', { name: 'Text channel announcements', exact: true })).toBeVisible()
  })

  test('leads back to the list from a page that a card opened', async ({ page }) => {
    await openChannel(page)
    await page.goto('/social')
    await page.getByRole('button', { name: 'All', exact: true }).tap()
    await page.getByRole('button', { name: /Friend 01/ }).first().tap()
    const card = page.locator('.member-profile-dialog')
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: /message/i }).first().tap()
    const composer = page.getByRole('textbox', { name: 'Message @Friend 01' })
    await expect(composer).toBeVisible()
    await expect.poll(() => layer(page)).toBe(1)
    await page.goBack()
    const openDm = page.getByRole('button', { name: 'Open DM with Friend 01', exact: true })
    await expect(openDm).toBeVisible()
    await expect(card).toHaveCount(0)
    // The entry of the card, which is no longer open, is stepped over.
    await page.goBack()
    await expect(page).toHaveURL(/\/social$/)
    await expect.poll(() => onOverlayEntry(page)).toBe(false)
    await expect(openDm).toBeVisible()
  })

  test('keeps a picker open that a menu opened, and closes it with the back button', { tag: '@core' }, async ({ page }) => {
    await openChannel(page)
    await openMessageMenu(page)
    await expect.poll(() => onOverlayEntry(page)).toBe(true)
    // The picker is loaded when it is first needed, so it shows after the menu has closed.
    await messageMenu(page).getByRole('menuitem', { name: 'Add reaction' }).tap()
    const picker = page.locator('.message-reaction-picker')
    await expect(picker.locator('.chat-emoji-tabs')).toBeVisible()
    await goBack(page)
    await expect(picker).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Message #general' })).toBeVisible()
  })
})
