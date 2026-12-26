import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, createMockCoreState, installMockCoreApi } from './mock-core-api'

async function openChannel(page: Page) {
  const server = buildCoreServer()
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: buildCoreMembers() },
  })
  await installMockCoreApi(page, state)
  await page.goto('/servers')
  const field = page.locator('.message-input')
  await expect(field).toBeVisible()
  return field
}

test('offers emoji for a name typed after a colon and adds the chosen one', { tag: '@core' }, async ({ page }) => {
  const field = await openChannel(page)
  const list = page.getByRole('listbox', { name: 'Emoji suggestions' })
  await field.pressSequentially('see you there :smi')
  await expect(list.getByRole('option').first()).toHaveText(/:smile:/)
  await expect(field).toHaveAttribute('aria-activedescendant', /-0$/)
  await field.press('ArrowDown')
  await expect(list.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
  await field.press('ArrowUp')
  await field.press('Enter')
  await expect(field).toHaveValue('see you there 😄 ')
  await expect(list).toHaveCount(0)
  await field.pressSequentially(':heart')
  await field.press('Tab')
  await expect(field).toHaveValue('see you there 😄 ❤️ ')

  // Escape closes the list, and Enter sends again.
  await field.pressSequentially(':smi')
  await expect(list).toBeVisible()
  await field.press('Escape')
  await expect(list).toHaveCount(0)
  await field.press('Enter')
  await expect(field).toHaveValue('')
  await expect(page.locator('.message-content', { hasText: 'see you there 😄 ❤️ :smi' })).toBeVisible()

  // Nothing is offered for times, links, faces and names no emoji has; Enter sends.
  for (const text of ['at 21:30', 'https://a.example/b', 'fine :D', 'so :xqzw']) {
    await field.pressSequentially(text)
    await expect(list).toHaveCount(0)
    await field.press('Enter')
    await expect(field).toHaveValue('')
  }
})

test('offers emoji while a message is edited', async ({ page }) => {
  const field = await openChannel(page)
  await field.fill('first try')
  await field.press('Enter')
  await expect(page.locator('.message-content', { hasText: 'first try' })).toBeVisible()
  await field.press('ArrowUp')
  const editor = page.getByRole('textbox', { name: 'Edit message' })
  await expect(editor).toBeFocused()
  await editor.pressSequentially(' :tada')
  const list = page.getByRole('listbox', { name: 'Emoji suggestions' })
  await expect(list).toBeInViewport({ ratio: 1 })
  await editor.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(editor).toBeFocused()
  await editor.pressSequentially(':')
  await list.getByRole('option').first().click()
  await expect(editor).toHaveValue('first try 🎉 ')
  await expect(editor).toBeFocused()
})

test('an emoji can be chosen by touch on a phone, in a DM', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  const [friend] = buildFriends(1)
  const dm = { id: 'dm-emoji', peer_id: friend.id, peer_username: friend.username, peer_avatar_url: null, peer_status: 'online', unread_count: 0, last_message_at: new Date().toISOString(), pinned_at: null, is_pinned: false }
  await installMockCoreApi(page, createMockCoreState({ friends: [friend], dmChannels: [dm] }))
  await page.goto('/social')
  await page.getByRole('button', { name: /^Message/ }).tap()
  const field = page.locator('.message-input')
  await field.tap()
  await page.keyboard.type(':kalp')
  const option = page.getByRole('listbox', { name: 'Emoji suggestions' }).getByRole('option').first()
  await expect(option).toBeInViewport({ ratio: 1 })
  await option.tap()
  await expect(field).toHaveValue(/^\p{Extended_Pictographic}.* $/u)
  await expect(field).toBeFocused()
  await context.close()
})
