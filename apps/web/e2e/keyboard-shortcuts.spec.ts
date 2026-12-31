import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

function shortcutState() {
  const first = buildCoreServer()
  const second = buildCoreServer({ id: 'server-b', name: 'Second Guild' })
  const firstChannels = buildCoreChannels(first.id)
  const secondChannels = buildCoreChannels(second.id)
  const general = firstChannels.find((channel) => channel.name === 'general')!
  const textOf = (channels: typeof firstChannels) => channels.filter((channel) => channel.channel_type === 'text')
  const state = createMockCoreState({
    servers: [first, second],
    channelsByServerId: { [first.id]: firstChannels, [second.id]: secondChannels },
    membersByServerId: { [first.id]: buildCoreMembers(), [second.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [
        buildServerMessage(general.id, 'Hello there', { id: 'k-1' }),
        buildServerMessage(general.id, 'Anyone around?', { id: 'k-2' }),
      ],
    },
  })
  const unreadElsewhere = textOf(secondChannels)[0]
  state.notificationState = {
    ...state.notificationState,
    channels: [{ channel_id: unreadElsewhere.id, server_id: second.id, unread_count: 3, mention_count: 0 }],
  }
  return { state, first, second, firstText: textOf(firstChannels), unreadElsewhere }
}

const composerFor = (page: import('@playwright/test').Page, channel: string) => page.getByRole('textbox', { name: `Message #${channel}` })

test.describe('keyboard shortcuts', () => {
  test.use({ viewport: { width: 1366, height: 768 } })

  test('Alt+Down and Alt+Up move between text channels without leaving the keyboard', { tag: '@core' }, async ({ page }) => {
    const { state, firstText } = shortcutState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await expect(composerFor(page, firstText[0].name)).toBeVisible()
    await composerFor(page, firstText[0].name).click()
    await page.keyboard.press('Alt+ArrowDown')
    await expect(composerFor(page, firstText[1].name)).toBeVisible()
    await page.keyboard.press('Alt+ArrowUp')
    await expect(composerFor(page, firstText[0].name)).toBeVisible()
  })

  test('Alt+Shift+Down opens the next unread channel, in another server too', { tag: '@core' }, async ({ page }) => {
    const { state, unreadElsewhere } = shortcutState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await expect(page.locator('.chat-header .channel-title')).toHaveText('general')
    // The channels and unread counts of the other server load after the open channel is shown.
    await expect(async () => {
      await page.keyboard.press('Alt+Shift+ArrowDown')
      await expect(page.locator('.channel-header-server')).toContainText('Second Guild', { timeout: 1000 })
    }).toPass()
    await expect(composerFor(page, unreadElsewhere.name)).toBeVisible()
  })

  test('Shift+Esc marks the open channel read again after Mark unread', { tag: '@core' }, async ({ page }) => {
    const { state } = shortcutState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    const row = page.locator('[data-message-id="k-1"]')
    await row.hover()
    await row.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menuitem', { name: 'Mark unread' }).click()
    await expect(page.locator('.message-unread-divider')).toHaveCount(1)
    const readsBefore = state.channelReadMarks.length
    await page.keyboard.press('Shift+Escape')
    await expect(page.locator('.message-unread-divider')).toHaveCount(0)
    await expect.poll(() => state.channelReadMarks.length).toBeGreaterThan(readsBefore)
  })

  test('Ctrl+/ lists the shortcuts and Esc closes the list', { tag: '@core' }, async ({ page }) => {
    const { state } = shortcutState()
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await composerFor(page, 'general').click()
    await page.keyboard.press('Control+/')
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(dialog).toBeVisible()
    for (const section of ['Navigation', 'Messages', 'Voice']) await expect(dialog.getByRole('region', { name: section })).toBeVisible()
    await expect(dialog).toContainText('Previous or next unread channel')
    // Shortcuts do not act while the list is open.
    await page.keyboard.press('Alt+ArrowDown')
    await expect(page.locator('.chat-header .channel-title')).toHaveText('general')
    // Every shortcut is in sight without scrolling, in both languages.
    const hiddenIn = (window: typeof dialog) => window.locator('.keyboard-shortcuts-columns')
      .evaluate((element) => [element.scrollHeight - element.clientHeight, element.scrollWidth - element.clientWidth])
    await page.setViewportSize({ width: 1280, height: 800 })
    expect(await hiddenIn(dialog)).toEqual([0, 0])
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    await page.evaluate(() => localStorage.setItem('voxpery-settings-language', 'tr'))
    await page.reload()
    await expect(page.locator('.chat-header .channel-title')).toHaveText('general')
    await page.keyboard.press('Control+/')
    const turkish = page.getByRole('dialog', { name: 'Klavye kısayolları' })
    await expect(turkish).toBeVisible()
    expect(await hiddenIn(turkish)).toEqual([0, 0])
    // One column on a phone.
    await page.setViewportSize({ width: 390, height: 844 })
    expect((await hiddenIn(turkish))[1]).toBe(0)
    await turkish.getByRole('button', { name: 'Kapat' }).click()
    await expect(turkish).toHaveCount(0)
  })
})
