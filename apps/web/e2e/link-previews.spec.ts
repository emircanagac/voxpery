import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const ME = { user_id: 'user-local', username: 'localuser', avatar_url: undefined, role_color: null }
const CARD = {
  url: 'https://trails.example/north-loop',
  host: 'trails.example',
  title: 'North Loop: a day hike around three lakes',
  description: 'A quiet loop with two swimming spots.',
}

async function openChannel(page: Page) {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  const linked = buildServerMessage(general.id, `Saturday? ${CARD.url}`, { id: 'linked', author: ME, created_at: '2026-12-02T09:00:00.000Z' })
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [
        ...Array.from({ length: 40 }, (_, index) => buildServerMessage(general.id, `Filler ${index}`, {
          id: `filler-${index}`,
          created_at: new Date(Date.parse('2026-12-01T10:00:00.000Z') + index * 600_000).toISOString(),
        })),
        { ...linked, link_previews: [CARD] },
      ],
    },
  })
  state.features = { ...state.features, link_previews_enabled: true }
  await installMockCoreApi(page, state)
  await page.route('**/api/messages/item/linked/link-previews', (route) => route.fulfill({ json: linked }))
  await page.goto('/servers')
  return general
}

test.describe('link previews', () => {
  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 780 }]) {
    test(`a card is in view at the end of the chat and its author can remove it (${viewport.width}px)`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await openChannel(page)
      const message = page.locator('[data-message-id="linked"]')
      const card = message.getByRole('link', { name: /trails\.example North Loop/ })
      await expect(card).toBeInViewport({ ratio: 1 })
      // chatMessageLayout.ts counts on this height with the 6px gap above it.
      expect((await card.boundingBox())!.height).toBe(94)

      await card.click()
      await expect(page.getByRole('dialog', { name: 'External Link Warning' })).toContainText(CARD.url)
      await page.getByRole('button', { name: 'Cancel' }).click()

      const removal = page.waitForRequest((request) => request.method() === 'DELETE' && request.url().endsWith('/link-previews'))
      await message.hover()
      await message.getByRole('button', { name: 'Remove link previews' }).click()
      await removal
      await expect(card).toHaveCount(0)
      await expect(message).toBeInViewport({ ratio: 1 })
    })
  }

  test('turned off in Appearance, cards are hidden and sent messages ask for none', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    const general = await openChannel(page)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Appearance' }).click()
    const toggle = page.getByRole('button', { name: 'Link previews', exact: true })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Escape')
    await expect(page.locator('.link-preview-card')).toHaveCount(0)

    const sent = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes(`/api/messages/${general.id}`))
    await page.getByRole('textbox', { name: 'Message #general' }).fill(CARD.url)
    await page.keyboard.press('Enter')
    expect((await sent).postDataJSON()).toMatchObject({ content: CARD.url, link_previews: false })
  })
})
