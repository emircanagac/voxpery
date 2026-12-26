import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const OWN = { user_id: 'user-local', username: 'localuser', avatar_url: undefined, role_color: null }

function menuState() {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')
  if (!general) throw new Error('Core channel fixture is incomplete.')
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 28, 20, minute)).toISOString()
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [
        buildServerMessage(general.id, 'Earlier talk', { id: 'm-1', created_at: at(1) }),
        buildServerMessage(general.id, '**Plans** for tonight', { id: 'm-2', created_at: at(2) }),
        buildServerMessage(general.id, 'My own answer', { id: 'm-3', created_at: at(3), author: OWN }),
        buildServerMessage(general.id, 'Latest from a friend', { id: 'm-4', created_at: at(4) }),
      ],
    },
  })
  return { state, server, general }
}

test.describe('message menu', () => {
  test.use({ viewport: { width: 1366, height: 768 } })

  test('keeps four buttons on the bar and the rest in the menu, in order', { tag: '@core' }, async ({ page }) => {
    const { state } = menuState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')

    const own = page.locator('[data-message-id="m-3"]')
    await own.hover()
    expect(await own.locator('.message-inline-actions > button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))))
      .toEqual(['Add reaction', 'Reply', 'Edit', 'More message actions'])
    const other = page.locator('[data-message-id="m-2"]')
    await other.hover()
    expect(await other.locator('.message-inline-actions > button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))))
      .toEqual(['Add reaction', 'Reply', 'More message actions'])
    await other.getByRole('button', { name: 'More message actions' }).click()
    const menu = page.getByRole('menu', { name: 'Message actions' })
    await expect(menu.getByRole('menuitem')).toHaveText(['Copy text', 'Copy message link', 'Pin message', 'Mark unread', 'Report', 'Delete message…'])
    await expect(menu.getByRole('menuitem', { name: 'Delete message…' })).toHaveClass(/danger/)
  })

  test('works with the keyboard alone and returns the focus to the button', { tag: '@core' }, async ({ page }) => {
    const { state } = menuState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')

    const trigger = page.locator('[data-message-id="m-2"]').getByRole('button', { name: 'More message actions' })
    const menu = page.getByRole('menu', { name: 'Message actions' })
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(menu.getByRole('menuitem', { name: 'Copy text' })).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(menu.getByRole('menuitem', { name: 'Delete message…' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(trigger).toBeFocused()

    // Tab closes the menu and goes on from the button.
    await page.keyboard.press('Enter')
    await expect(menu.getByRole('menuitem', { name: 'Copy text' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(menu).toHaveCount(0)
    expect(await page.evaluate(() => document.activeElement?.closest('[data-message-id]')?.getAttribute('data-message-id') ?? document.activeElement?.tagName)).not.toBe('BODY')

    // The delete question returns to the message box, as it does with the mouse.
    await trigger.focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Delete this message?' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Delete this message?' })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Message #general' })).toBeFocused()
  })

  test('copies the text and a link that names the message', { tag: '@core' }, async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Clipboard permissions are granted in Chromium only.')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { state, server, general } = menuState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')

    const row = page.locator('[data-message-id="m-2"]')
    await row.hover()
    await row.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menuitem', { name: 'Copy text' }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('**Plans** for tonight')
    await row.hover()
    await row.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menuitem', { name: 'Copy message link' }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(`${new URL(page.url()).origin}/servers/${server.id}/${general.id}/m-2`)
  })

  test('marks the channel unread from the chosen message', { tag: '@core' }, async ({ page }) => {
    const { state, general } = menuState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')

    const row = page.locator('[data-message-id="m-2"]')
    await row.hover()
    await row.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menuitem', { name: 'Mark unread' }).click()
    // The divider sits right above the chosen message, and the badge counts the messages of
    // others from it on (not the user's own answer).
    await expect(page.locator('.message-unread-divider')).toHaveCount(1)
    expect(await page.evaluate(() => document.querySelector('.message-unread-divider')?.closest('[data-message-id]')?.getAttribute('data-message-id'))).toBe('m-2')
    await expect.poll(() => state.notificationState.channels.find((entry) => entry.channel_id === general.id)?.unread_count).toBe(2)
    // The mark stays while the channel is open: neither the read mark the channel scheduled when it
    // opened (sent 800 ms later) nor a return to the window undoes it.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForTimeout(1200)
    expect(state.notificationState.channels.find((entry) => entry.channel_id === general.id)?.unread_count).toBe(2)
    await expect(page.locator('.message-unread-divider')).toHaveCount(1)
  })

  test('edits the last own message with the up arrow in an empty box', { tag: '@core' }, async ({ page }) => {
    const { state } = menuState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')

    const composer = page.getByRole('textbox', { name: 'Message #general' })
    await composer.click()
    await composer.press('ArrowUp')
    const editor = page.locator('[data-message-id="m-3"]').getByRole('textbox', { name: 'Edit message' })
    await expect(editor).toHaveValue('My own answer')
    await editor.press('Escape')
    await composer.fill('draft')
    await composer.press('ArrowUp')
    await expect(page.getByRole('textbox', { name: 'Edit message' })).toHaveCount(0)
  })

  test('opens a new text channel right after creating it', { tag: '@core' }, async ({ page }) => {
    const { state } = menuState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')

    await page.getByRole('button', { name: 'Create channel in GENERAL' }).click()
    const dialog = page.getByRole('dialog', { name: 'Create a channel' })
    await dialog.getByPlaceholder('e.g. general').fill('fresh-ideas')
    await dialog.getByRole('button', { name: 'Create channel' }).click()
    await expect(page.getByRole('textbox', { name: 'Message #fresh-ideas' })).toBeVisible()
  })
})
