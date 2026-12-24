import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const LINES = Array.from({ length: 8 }, (_, index) => `Line ${index + 1}`).join('\n')

function chatState() {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  return createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: Array.from({ length: 40 }, (_, index) => buildServerMessage(general.id, `Message ${index}`, {
        id: `message-${index}`,
        author: { user_id: 'user-local', username: 'localuser', avatar_url: undefined, role_color: null },
        created_at: new Date(Date.UTC(2026, 0, 15, 10, index)).toISOString(),
      })),
    },
  })
}

test.describe('message box height', () => {
  for (const [name, viewport, limit] of [['desktop', { width: 1366, height: 768 }, 300], ['phone', { width: 375, height: 740 }, 740 * 0.33]] as const) {
    test(`follows the text up to a limit and keeps the latest message in view (${name})`, { tag: '@core' }, async ({ page }) => {
      await installMockCoreApi(page, chatState())
      await page.setViewportSize(viewport)
      await page.goto('/servers')
      const box = page.locator('textarea[data-message-composer]')
      const last = page.locator('[data-message-id="message-39"]')
      await expect(last).toBeVisible()
      const height = () => box.evaluate((field) => field.offsetHeight)
      const oneLine = await height()
      expect(oneLine).toBeLessThan(50)

      await box.fill(LINES)
      await expect.poll(height).toBe(oneLine + 7 * 20)
      expect(await box.evaluate((field) => field.scrollHeight <= field.clientHeight)).toBe(true)
      // The message box never covers the latest message, also where it lies over the chat.
      await expect.poll(async () => {
        const message = await last.boundingBox()
        const composer = await page.locator('.message-input-wrapper').boundingBox()
        return !!message && !!composer && message.y + message.height <= composer.y
      }).toBe(true)
      // The buttons stay on the last line.
      const send = (await page.getByRole('button', { name: 'Send message' }).boundingBox())!
      const field = (await box.boundingBox())!
      expect(field.y + field.height - (send.y + send.height)).toBeLessThan(10)

      await box.fill(`${LINES}\n${LINES}\n${LINES}`)
      await expect.poll(height).toBeLessThanOrEqual(Math.ceil(limit))
      expect(await box.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)

      await box.fill('Line 1\nLine 2')
      await expect.poll(height).toBe(oneLine + 20)
      await box.press('Enter')
      await expect(box).toHaveValue('')
      await expect.poll(height).toBe(oneLine)
    })
  }

  test('does not move the history being read, and the edit box follows its text too', { tag: '@core' }, async ({ page }) => {
    await installMockCoreApi(page, chatState())
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/servers')
    await expect(page.locator('[data-message-id="message-39"]')).toBeVisible()
    await page.locator('.chat-messages').hover()
    await page.mouse.wheel(0, -500)
    await expect(page.locator('[data-message-id="message-39"]')).not.toBeInViewport()
    // The message in the middle of the view, clear of the message box when it grows.
    const id = await page.locator('.chat-messages').evaluate((list) => {
      const { top } = list.getBoundingClientRect()
      return [...list.querySelectorAll<HTMLElement>('[data-message-id]')].find((item) => item.getBoundingClientRect().top > top + 150)!.dataset.messageId
    })
    const row = page.locator(`[data-message-id="${id}"]`)
    const before = (await row.boundingBox())!.y
    const box = page.locator('textarea[data-message-composer]')
    await box.fill(LINES)
    await expect.poll(() => box.evaluate((field) => field.offsetHeight)).toBeGreaterThan(150)
    expect((await row.boundingBox())!.y).toBe(before)

    await row.hover()
    await row.getByRole('button', { name: 'Edit' }).click()
    const editor = row.getByRole('textbox', { name: 'Edit message' })
    const oneLine = await editor.evaluate((field) => field.offsetHeight)
    expect(oneLine).toBeLessThan(50)
    await editor.fill(LINES)
    await expect.poll(() => editor.evaluate((field) => field.offsetHeight)).toBeGreaterThan(oneLine + 100)
    expect(await editor.evaluate((field) => field.scrollHeight <= field.clientHeight)).toBe(true)
  })
})
