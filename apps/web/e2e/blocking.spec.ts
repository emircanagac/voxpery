import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const me = { user_id: 'user-local', username: 'localuser', avatar_url: undefined, role_color: null }

async function openGeneral(page: Page) {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 15, 10, minute)).toISOString()
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [
        buildServerMessage(general.id, 'Good morning', { id: 'm1', created_at: at(0), author: me }),
        buildServerMessage(general.id, 'First unwanted text', { id: 'm2', created_at: at(1) }),
        buildServerMessage(general.id, 'Second unwanted text', { id: 'm3', created_at: at(2) }),
        buildServerMessage(general.id, 'Anyway, lunch at noon', {
          id: 'm4',
          created_at: at(3),
          author: me,
          reply_to: { id: 'm3', author: { user_id: 'friend-01', username: 'Friend 01' }, preview: 'Second unwanted text', has_attachments: false, deleted: false },
        }),
      ],
    },
    dmChannels: [{ id: 'dm-1', peer_id: 'friend-01', peer_username: 'Friend 01', peer_avatar_url: null, peer_status: 'online', unread_count: 0, last_message_at: null, pinned_at: null, is_pinned: false }],
  })
  await installMockCoreApi(page, state)
  await page.goto('/servers')
  await expect(page.locator('.message-text', { hasText: 'Anyway, lunch at noon' })).toBeVisible()
  return state
}

async function blockFromMessage(page: Page) {
  await page.locator('.message', { hasText: 'First unwanted text' }).getByRole('button', { name: 'View profile for Friend 01' }).click()
  await page.getByRole('dialog', { name: 'Friend 01' }).getByRole('button', { name: 'Block…' }).click()
  const question = page.getByRole('dialog', { name: 'Block Friend 01?' })
  await expect(question).toContainText('They are not told.')
  await question.getByRole('button', { name: 'Block', exact: true }).click()
  await expect(question).toHaveCount(0)
}

test('folds the messages of a blocked person until they are opened', async ({ page }) => {
  await openGeneral(page)
  await blockFromMessage(page)

  const line = page.getByRole('button', { name: '2 messages from people you blocked' })
  await expect(line).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.chat-messages')).not.toContainText('unwanted text')
  await expect(page.locator('.message-reply-quote')).toHaveText('Message from someone you blocked')

  await line.click()
  await expect(page.locator('.message-text', { hasText: 'First unwanted text' })).toBeVisible()
  await line.click()
  await expect(page.locator('.chat-messages')).not.toContainText('unwanted text')

  // Folded from the first moment after a restart, also while the list is on its way.
  await page.route('**/api/blocks', () => {})
  await page.reload()
  await expect(line).toBeVisible()
  await expect(page.locator('.chat-messages')).not.toContainText('unwanted text')
})

test('closes the direct conversation with a blocked person and lifts the block in the settings', async ({ page }) => {
  const state = await openGeneral(page)
  await blockFromMessage(page)
  expect(state.blockedUsers.map((person) => person.id)).toEqual(['friend-01'])

  await page.goto('/social')
  await page.getByRole('button', { name: 'Open DM with Friend 01' }).click()
  await expect(page.locator('.blocked-person-notice')).toContainText('You blocked Friend 01')
  await expect(page.locator('[data-message-composer]:visible')).toHaveCount(0)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Privacy & Data' }).click()
  await page.getByRole('button', { name: 'Unblock Friend 01' }).click()
  await expect(page.getByText('You have not blocked anyone')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-message-composer]:visible')).toBeVisible()
  expect(state.blockedUsers).toEqual([])
})
