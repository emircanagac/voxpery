import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

function chatState() {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')
  if (!general) throw new Error('Core channel fixture is incomplete.')
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [
        buildServerMessage(general.id, 'Question from a friend', { id: 'friend-message' }),
        buildServerMessage(general.id, 'My own note', {
          id: 'own-message',
          author: { user_id: 'user-local', username: 'localuser', avatar_url: undefined, role_color: null },
        }),
      ],
    },
  })
  return { state, general }
}

test.describe('chat keyboard focus', () => {
  test('Escape cancels a reply and keeps the draft', { tag: '@core' }, async ({ page }) => {
    const { state } = chatState()
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/servers')

    const friendRow = page.locator('[data-message-id="friend-message"]')
    await friendRow.hover()
    await friendRow.getByRole('button', { name: 'Reply' }).click()
    const cancelReply = page.getByRole('button', { name: 'Cancel reply' })
    await expect(cancelReply).toBeVisible()
    const composer = page.getByRole('textbox', { name: 'Message #general' })
    await composer.click()
    await composer.fill('half written answer')
    await composer.press('Escape')
    await expect(cancelReply).toHaveCount(0)
    await expect(composer).toHaveValue('half written answer')
    await expect(composer).toBeFocused()
  })

  test('returns the caret to the message box after editing or deleting a message', { tag: '@core' }, async ({ page }) => {
    const { state, general } = chatState()
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/servers')

    const composer = page.getByRole('textbox', { name: 'Message #general' })
    const ownRow = page.locator('[data-message-id="own-message"]')
    await ownRow.hover()
    await ownRow.getByRole('button', { name: 'Edit' }).click()
    const editor = ownRow.getByRole('textbox', { name: 'Edit message' })
    // Typing goes on where the text ends.
    await expect(editor).toBeFocused()
    expect(await editor.evaluate((field: HTMLTextAreaElement) => field.selectionStart === field.value.length)).toBe(true)
    await editor.fill('My edited note')
    await editor.press('Enter')
    await expect(page.getByText('My edited note')).toBeVisible()
    await expect(composer).toBeFocused()

    await ownRow.hover()
    await ownRow.getByRole('button', { name: 'Edit' }).click()
    await ownRow.getByRole('textbox', { name: 'Edit message' }).press('Escape')
    await expect(composer).toBeFocused()

    await ownRow.hover()
    await ownRow.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menuitem', { name: 'Delete message' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this message?' })
    await dialog.getByRole('button', { name: 'Keep it' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(composer).toBeFocused()

    await ownRow.hover()
    await ownRow.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menuitem', { name: 'Delete message' }).click()
    await page.getByRole('dialog', { name: 'Delete this message?' }).getByRole('button', { name: 'Delete message' }).click()
    await expect(ownRow).toHaveCount(0)
    await expect.poll(() => state.messagesByChannelId[general.id].some((message) => message.id === 'own-message')).toBe(false)
    await expect(composer).toBeFocused()
    await page.keyboard.type('still typing')
    await expect(composer).toHaveValue('still typing')
  })

  test('keeps the keyboard in the direct message delete question and returns to the message box', { tag: '@core' }, async ({ page }) => {
    const own = buildServerMessage('dm-1', 'My own direct message', {
      id: 'own-dm',
      author: { user_id: 'user-local', username: 'localuser', avatar_url: undefined, role_color: null },
    })
    const state = createMockCoreState({
      friends: buildFriends(1),
      dmChannels: [{ id: 'dm-1', peer_id: 'friend-01', peer_username: 'Friend 01', peer_avatar_url: null, peer_status: 'online', unread_count: 0, last_message_at: null, pinned_at: null, is_pinned: false }],
      dmMessagesByChannelId: { 'dm-1': [own] },
    })
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/social')
    await page.getByRole('button', { name: /^Open DM with/ }).click()

    const row = page.locator('[data-message-id="own-dm"]')
    const composer = page.locator('textarea[data-message-composer]')
    const dialog = page.getByRole('dialog', { name: 'Delete this message?' })
    const openQuestion = async () => {
      await row.hover()
      await row.getByRole('button', { name: 'More message actions' }).click()
      await page.getByRole('menuitem', { name: 'Delete message' }).click()
      await expect(dialog.locator(':focus')).toHaveCount(1)
    }
    await openQuestion()
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press('Tab')
      await expect(dialog.locator(':focus')).toHaveCount(1)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(row).toBeVisible()
    await expect(composer).toBeFocused()

    await openQuestion()
    await dialog.getByRole('button', { name: 'Delete message' }).click()
    await expect(row).toHaveCount(0)
    await expect(composer).toBeFocused()
  })

  test('returns to the friend after a dialog opened from the friend menu', async ({ page }) => {
    await installMockCoreApi(page, createMockCoreState({ friends: buildFriends(2) }))
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/social')
    await page.locator('.social-content--friends').getByRole('button', { name: 'All', exact: true }).click()
    const more = page.locator('.home-member-row').first().getByRole('button', { name: /^More actions for/ })
    for (const [key, dialog] of [['Home', '.member-profile-dialog'], ['End', '.confirm-modal']] as const) {
      await more.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('menu')).toBeVisible()
      await page.keyboard.press(key)
      await page.keyboard.press('Enter')
      await expect(page.locator(dialog)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator(dialog)).toHaveCount(0)
      await expect(more).toBeFocused()
    }
  })
})
