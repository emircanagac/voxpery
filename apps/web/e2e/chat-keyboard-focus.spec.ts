import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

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
    const dialog = page.getByRole('dialog', { name: 'Delete message' })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(composer).toBeFocused()

    await ownRow.hover()
    await ownRow.getByRole('button', { name: 'More message actions' }).click()
    await page.getByRole('menuitem', { name: 'Delete message' }).click()
    await page.getByRole('dialog', { name: 'Delete message' }).getByRole('button', { name: 'Delete' }).click()
    await expect(ownRow).toHaveCount(0)
    await expect.poll(() => state.messagesByChannelId[general.id].some((message) => message.id === 'own-message')).toBe(false)
    await expect(composer).toBeFocused()
    await page.keyboard.type('still typing')
    await expect(composer).toHaveValue('still typing')
  })
})
