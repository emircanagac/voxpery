import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

function layoutState() {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id).map((channel) => (
    channel.name === 'general' ? { ...channel, name: 'community' } : channel
  ))
  const text = channels.find((channel) => channel.name === 'community')
  if (!text) throw new Error('Core channel fixture is incomplete.')
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [text.id]: [
        buildServerMessage(text.id, '**Pinned** rules for the ~~old~~ new season, please read them before you post', { id: 'pinned-message' }),
        buildServerMessage(text.id, 'React to this one', { id: 'react-message' }),
      ],
    },
  })
  state.pinnedMessageIdsByChannelId = { [text.id]: ['pinned-message'] }
  state.friends = buildFriends(1)
  state.dmChannels = [{ id: 'dm-friend-01', peer_id: 'friend-01', peer_username: 'Friend 01', peer_avatar_url: null,
    peer_status: 'online', last_message_at: null, unread_count: 0, pinned_at: null, is_pinned: false }]
  return state
}

async function openReactionPicker(page: Page, phone: boolean) {
  const row = page.locator('[data-message-id="react-message"]')
  await expect(row).toBeVisible()
  if (phone) {
    await row.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menu', { name: 'Message actions' }).getByRole('menuitem', { name: 'Add reaction' }).click()
  } else {
    await row.hover()
    await row.getByRole('button', { name: 'Add reaction' }).click()
  }
  const tabs = page.locator('.message-reaction-picker .chat-emoji-tabs')
  await expect(tabs).toBeVisible()
  return tabs
}

/** Every category tab is inside the picker, and the tab row neither scrolls nor shows a scrollbar. */
async function expectAllTabsVisible(page: Page) {
  const tabs = page.locator('.message-reaction-picker .chat-emoji-tabs')
  await expect.poll(() => tabs.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const buttons = [...element.querySelectorAll('button')].map((button) => button.getBoundingClientRect())
    return buttons.length >= 10
      && element.scrollWidth <= element.clientWidth + 1
      && element.offsetHeight - element.clientHeight <= 1
      && buttons.every((rect) => rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5 && rect.width >= 28)
  })).toBe(true)
}

// Every message text size (Settings > Appearance) keeps these layouts.
for (const textSize of ['small', 'default', 'large'] as const) {
  test.describe(`message text ${textSize}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((size) => localStorage.setItem('voxpery-settings-message-text-size', size), textSize)
    })

    test.describe('chat layout on desktop', () => {
      test('fits every reaction category tab without a scrollbar', { tag: '@core' }, async ({ page }) => {
        await installMockCoreApi(page, layoutState())
        await page.setViewportSize({ width: 1366, height: 768 })
        await page.goto('/servers')
        await openReactionPicker(page, false)
        await expectAllTabsVisible(page)
      })

      test('keeps the pinned panel inside the window and quotes pins as plain text', { tag: '@core' }, async ({ page }) => {
        await installMockCoreApi(page, layoutState())
        await page.setViewportSize({ width: 1366, height: 768 })
        await page.goto('/servers')
        await page.getByRole('button', { name: 'Pinned messages' }).click()
        const panel = page.locator('.chat-header-pinned-dropdown')
        await expect(panel).toContainText('Pinned rules for the old new season')
        await expect(panel).not.toContainText('**')
        await expect.poll(() => panel.evaluate((element) => {
          const rect = element.getBoundingClientRect()
          const chat = document.querySelector('.chat-area')!.getBoundingClientRect()
          return rect.left >= chat.left && rect.right <= window.innerWidth
        })).toBe(true)
      })
    })

    for (const width of [375, 320]) {
      test.describe(`chat layout on a ${width} px phone`, () => {
        // Width-based phone layout with touch; `isMobile` is left out because Firefox does not support it.
        test.use({ viewport: { width, height: 740 }, hasTouch: true })

        test('fits every reaction category tab without a scrollbar', { tag: '@core' }, async ({ page }) => {
          await installMockCoreApi(page, layoutState())
          await page.goto('/servers')
          await openReactionPicker(page, true)
          await expectAllTabsVisible(page)
        })

        test('opens the pinned panel inside the chat column, clear of the server rail', { tag: '@core' }, async ({ page }) => {
          await installMockCoreApi(page, layoutState())
          await page.goto('/servers')
          await page.getByRole('button', { name: 'Pinned messages' }).click()
          const panel = page.locator('.chat-header-pinned-dropdown')
          await expect(panel).toBeVisible()
          await expect.poll(() => panel.evaluate((element) => {
            const rect = element.getBoundingClientRect()
            const rail = document.querySelector('.unified-sidebar')?.getBoundingClientRect()
            const card = element.querySelector('.chat-header-pinned-item')?.getBoundingClientRect()
            return rect.left >= (rail?.right ?? 0)
              && rect.right <= window.innerWidth
              && !!card && card.left >= rect.left && card.right <= rect.right
          })).toBe(true)
        })

        test('shows a short channel name in full beside the header buttons', { tag: '@core' }, async ({ page }) => {
          await installMockCoreApi(page, layoutState())
          await page.goto('/servers')
          const title = page.locator('.chat-header .channel-title')
          await expect(title).toHaveText('community')
          await expect.poll(() => title.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
          for (const name of ['Open channel list', 'Search in conversation', 'Pinned messages']) {
            await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
          }
        })

        test('goes back to the direct message list from a DM and from Friends', { tag: '@core' }, async ({ page }) => {
          await installMockCoreApi(page, layoutState())
          await page.goto('/social')
          const back = page.getByRole('button', { name: 'Open direct messages', exact: true })
          await expect(back).toBeVisible()
          await back.click()
          const openDm = page.getByRole('button', { name: 'Open DM with Friend 01', exact: true })
          await expect(openDm).toBeVisible()
          await openDm.click()
          await expect(page.getByRole('textbox', { name: 'Message @Friend 01' })).toBeVisible()
          await page.getByRole('button', { name: 'Open direct messages', exact: true }).click()
          await expect(page.getByRole('button', { name: 'Open DM with Friend 01', exact: true })).toBeVisible()
        })
      })
    }
  })
}
