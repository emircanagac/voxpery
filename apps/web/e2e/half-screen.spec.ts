import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const channels = buildCoreChannels('s1')

test.beforeEach(async ({ page }) => {
  await installMockCoreApi(page, createMockCoreState({
    servers: [buildCoreServer({ id: 's1', name: 'Campfire Crew' })],
    channelsByServerId: { s1: channels },
    membersByServerId: { s1: buildCoreMembers() },
  }))
})

// Half of a 1920 px screen at 100%, 125% and 150%, and the boundaries.
for (const { width, columns } of [
  { width: 960, columns: 4 }, { width: 958, columns: 4 }, { width: 900, columns: 4 },
  { width: 899, columns: 3 }, { width: 766, columns: 3 }, { width: 638, columns: 3 }, { width: 620, columns: 3 },
  { width: 619, columns: 1 },
]) {
  test(`a window of ${width} px shows ${columns === 1 ? 'the phone layout' : `${columns} columns`}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await page.goto('/servers')
    await expect(page.getByRole('textbox', { name: /Message #general/ })).toBeVisible()
    const channelRow = page.locator('.channel-item', { hasText: 'announcements' })
    const members = page.locator('.member-sidebar:not(.member-sidebar--sheet)')
    if (columns === 1) await expect(channelRow).not.toBeInViewport()
    else await expect(channelRow).toBeInViewport()
    await expect(members).toBeVisible({ visible: columns === 4 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await expect(page.locator('.support-dock')).toBeVisible({ visible: columns === 4 })
  })
}

test('the member list opens over the chat for the moment, and wide windows keep their choice', async ({ page }) => {
  await page.setViewportSize({ width: 766, height: 700 })
  await page.goto('/servers')
  const button = page.locator('.chat-header-member-btn')
  const members = page.locator('.member-sidebar')
  const input = page.getByRole('textbox', { name: /Message #general/ })
  await input.fill('half a thought')
  const chatWidth = (await page.locator('.chat-area').boundingBox())!.width
  await expect(members).toBeHidden()

  await button.click()
  await expect(members).toBeVisible()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  expect((await page.locator('.chat-area').boundingBox())!.width).toBe(chatWidth)
  await page.keyboard.press('Escape')
  await expect(members).toBeHidden()
  await button.click()
  await page.locator('.chat-messages, .messages-list').first().click({ position: { x: 20, y: 20 } })
  await expect(members).toBeHidden()
  await button.click()
  await button.click()
  await expect(members).toBeHidden()

  await page.setViewportSize({ width: 1280, height: 700 })
  await expect(members).toBeVisible()
  await expect(input).toHaveValue('half a thought')
})

test('a phone on its side keeps the phone layout', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto('/servers')
  await expect(page.locator('.chat-header-channels-btn:visible')).toBeVisible()
  await expect(page.locator('.channel-item', { hasText: 'announcements' })).not.toBeInViewport()
})

test('a touch tablet shows the button for the actions of a message', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 800, height: 1200 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  await installMockCoreApi(page, createMockCoreState({
    servers: [buildCoreServer({ id: 's1', name: 'Campfire Crew' })],
    channelsByServerId: { s1: channels },
    membersByServerId: { s1: buildCoreMembers() },
    messagesByChannelId: { [channels[0]!.id]: [buildServerMessage(channels[0]!.id, 'hello there', {})] },
  }))
  await page.goto('/servers')
  await expect(page.getByText('hello there')).toBeVisible()
  await expect(page.locator('.channel-item', { hasText: 'announcements' })).toBeInViewport()
  const more = page.getByRole('button', { name: 'More message actions' })
  await expect(more).toBeVisible()
  await expect(more.locator('xpath=..')).toHaveCSS('opacity', '1')
  await more.tap()
  await expect(page.getByRole('menuitem', { name: 'Reply' })).toBeVisible()
  await context.close()
})
