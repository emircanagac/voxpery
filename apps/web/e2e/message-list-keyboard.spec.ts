import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi, waitForApp } from './mock-core-api'

async function openChannel(page: Page, length = 40) {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const messages = Array.from({ length }, (_, index) => buildServerMessage(channels[0].id, `Line ${index}`, {
    id: `line-${index}`,
    created_at: new Date(Date.UTC(2026, 0, 15, 10, index * 10)).toISOString(),
  }))
  await installMockCoreApi(page, createMockCoreState({
    servers: [server], channelsByServerId: { [server.id]: channels }, membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: { [channels[0].id]: messages },
  }))
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/servers')
  await waitForApp(page)
  const last = page.locator(`[data-message-id="line-${length - 1}"]`)
  await expect(last).toBeVisible()
  return {
    list: page.getByLabel('Conversation messages'),
    composer: page.getByRole('textbox', { name: 'Message #general' }),
    row: (index: number) => page.locator(`[data-message-id="line-${index}"]`),
  }
}

test('the message list is one Tab stop', async ({ page }) => {
  const { list, composer } = await openChannel(page)
  await composer.focus()
  await page.keyboard.press('Shift+Tab')
  // Buttons between the list and the box, such as "Attach files", come first.
  for (let step = 0; step < 6 && !(await list.evaluate((element) => element === document.activeElement)); step += 1) {
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-message-id]'))).toBe(false)
    await page.keyboard.press('Shift+Tab')
  }
  await expect(list).toBeFocused()
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('.chat-messages'))).toBe(false)
  expect(await page.evaluate(() => !!document.activeElement?.closest('.chat-area'))).toBe(true)
})

test('the arrow keys go from message to message and Tab reaches the controls of one', async ({ page }) => {
  const { list, composer, row } = await openChannel(page)
  await list.focus()
  await page.keyboard.press('ArrowUp')
  await expect(row(39)).toBeFocused()
  await expect(row(39)).toHaveAccessibleName(/^Friend 01, .*, Line 39$/)
  await page.keyboard.press('ArrowUp')
  await expect(row(38)).toBeFocused()

  await page.keyboard.press('Tab')
  await expect(row(38).locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Shift+Tab')
  await expect(row(38)).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(list).toBeFocused()

  // Far rows are drawn when they are reached.
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Home')
  await expect(row(0)).toBeFocused()
  await expect(row(0)).toBeInViewport()
  await page.keyboard.press('ArrowDown')
  await expect(row(1)).toBeFocused()
  await page.keyboard.press('End')
  await expect(row(39)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(composer).toBeFocused()
})

test('a chosen message opens its menu, and the message box is one shortcut away', async ({ page }) => {
  const { list, composer, row } = await openChannel(page, 5)
  await list.focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Copy text' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menuitem', { name: 'Copy text' })).toHaveCount(0)
  await expect(row(4)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(composer).toBeFocused()

  await page.getByRole('button', { name: 'Text channel general', exact: true }).focus()
  await page.keyboard.press('Alt+KeyM')
  await expect(composer).toBeFocused()
  await page.keyboard.type('hello')
  await expect(composer).toHaveValue('hello')
})

test('"Skip to content" leads to the conversation', async ({ page }) => {
  await openChannel(page, 5)
  await page.locator('.skip-link').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  expect(await page.evaluate(() => !!document.activeElement?.closest('.chat-area'))).toBe(true)
})
