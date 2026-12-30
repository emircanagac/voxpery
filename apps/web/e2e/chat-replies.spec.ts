import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const ME = { user_id: 'user-local', username: 'localuser', avatar_url: undefined, role_color: null }

/** An old question of this user, followed by enough messages to scroll it out of view. */
function history(channelId: string) {
  return [
    buildServerMessage(channelId, 'Where do we **meet**?', { id: 'question', author: ME, created_at: '2026-12-01T09:00:00.000Z' }),
    ...Array.from({ length: 70 }, (_, index) => buildServerMessage(channelId, `Filler ${index}`, {
      id: `filler-${index}`,
      created_at: new Date(Date.parse('2026-12-01T10:00:00.000Z') + index * 600_000).toISOString(),
    })),
    buildServerMessage(channelId, 'At the station', {
      id: 'answer',
      created_at: '2026-12-02T09:00:00.000Z',
      reply_to: { id: 'question', author: { user_id: ME.user_id, username: ME.username }, preview: 'Where do we **meet**?', has_attachments: false, deleted: false },
    }),
  ]
}

async function expectReplyJumpAndDeletion(page: Page) {
  const answer = page.locator('[data-message-id="answer"]')
  const quote = answer.getByRole('button', { name: 'Reply to @localuser Where do we meet?' })
  await expect(quote).toBeVisible()
  await expect(page.locator('[data-message-id="question"]')).toHaveCount(0)
  await quote.click()
  const question = page.locator('[data-message-id="question"]')
  await expect(question).toBeInViewport()
  await expect(question.locator('.message-highlight-jump')).toBeVisible()

  await question.hover()
  await question.getByRole('button', { name: 'More message actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(question).toHaveCount(0)
}

test.describe('replies', () => {
  test('a channel reply points to its message, goes to it and says when it is deleted', { tag: '@core' }, async ({ page }) => {
    const server = buildCoreServer()
    const channels = buildCoreChannels(server.id)
    const general = channels.find((channel) => channel.name === 'general')!
    const state = createMockCoreState({
      servers: [server],
      channelsByServerId: { [server.id]: channels },
      membersByServerId: { [server.id]: buildCoreMembers() },
      messagesByChannelId: { [general.id]: history(general.id) },
    })
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/servers')

    const sent = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes(`/api/messages/${general.id}`))
    const last = page.locator('[data-message-id="answer"]')
    await last.hover()
    await last.getByRole('button', { name: 'Reply', exact: true }).click()
    await page.getByRole('textbox', { name: 'Message #general' }).fill('See you there')
    await page.keyboard.press('Enter')
    expect((await sent).postDataJSON()).toMatchObject({ content: 'See you there', reply_to_message_id: 'answer' })
    await expect(page.getByRole('button', { name: 'Reply to @Friend 01 At the station' })).toBeVisible()

    await expectReplyJumpAndDeletion(page)
    await page.getByRole('button', { name: 'Jump to latest messages' }).click()
    await expect(last.getByText('Deleted message')).toBeVisible()
  })

  test('a failed reply comes back to the message box with the message it answers', { tag: '@core' }, async ({ page }) => {
    const server = buildCoreServer()
    const channels = buildCoreChannels(server.id)
    const general = channels.find((channel) => channel.name === 'general')!
    await installMockCoreApi(page, createMockCoreState({
      servers: [server],
      channelsByServerId: { [server.id]: channels },
      membersByServerId: { [server.id]: buildCoreMembers() },
      messagesByChannelId: { [general.id]: [buildServerMessage(general.id, 'Question', { id: 'question' })] },
    }))
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/servers')
    const url = `**/api/messages/${general.id}`
    await page.route(url, (route) => (route.request().method() === 'POST'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Internal server error"}' })
      : route.fallback()))

    const question = page.locator('[data-message-id="question"]')
    await question.hover()
    await question.getByRole('button', { name: 'Reply', exact: true }).click()
    const composer = page.getByRole('textbox', { name: 'Message #general' })
    await composer.fill('Answer')
    await composer.press('Enter')
    await expect(page.getByRole('button', { name: 'Retry sending this message' })).toBeVisible()
    await expect(composer).toHaveValue('Answer')
    await expect(page.getByRole('button', { name: 'Cancel reply' })).toBeVisible()

    await page.unroute(url)
    const retried = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes(`/api/messages/${general.id}`))
    await page.getByRole('button', { name: 'Retry sending this message' }).click()
    expect((await retried).postDataJSON()).toMatchObject({ content: 'Answer', reply_to_message_id: 'question' })
    await expect(page.getByRole('button', { name: 'Reply to @Friend 01 Question' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Cancel reply' })).toHaveCount(0)
    await expect(composer).toHaveValue('')
  })

  // Without a live connection no event brings the change back, so the page itself has to follow it.
  for (const place of ['channel', 'direct message']) {
    test(`the reply bar follows an edit and a deletion made here (${place})`, async ({ page }) => {
      const server = buildCoreServer()
      const channels = buildCoreChannels(server.id)
      const general = channels.find((channel) => channel.name === 'general')!
      const isDm = place === 'direct message'
      const channelId = isDm ? 'dm-reply' : general.id
      const messages = [buildServerMessage(channelId, 'First text', { id: 'question', author: ME })]
      await installMockCoreApi(page, createMockCoreState({
        servers: [server],
        channelsByServerId: { [server.id]: channels },
        membersByServerId: { [server.id]: buildCoreMembers() },
        messagesByChannelId: isDm ? {} : { [channelId]: messages },
        friends: buildFriends(1),
        dmChannels: [{ id: 'dm-reply', peer_id: 'friend-01', peer_username: 'Friend 01', peer_avatar_url: null, peer_status: 'online', unread_count: 0, last_message_at: null, pinned_at: null, is_pinned: false }],
        dmMessagesByChannelId: isDm ? { [channelId]: messages } : {},
      }))
      await page.setViewportSize({ width: 1366, height: 768 })
      await page.goto(isDm ? '/social' : '/servers')
      if (isDm) await page.getByRole('button', { name: /^Open DM with/ }).click()

      const question = page.locator('[data-message-id="question"]')
      await question.hover()
      await question.getByRole('button', { name: 'Reply', exact: true }).click()
      const bar = page.locator('.message-reply-bar')
      await expect(bar).toContainText('First text')

      await question.hover()
      await question.getByRole('button', { name: 'Edit', exact: true }).click()
      const editor = question.getByRole('textbox', { name: 'Edit message' })
      await editor.fill('Second text')
      await editor.press('Enter')
      await expect(bar).toContainText('Second text')

      await question.hover()
      await question.getByRole('button', { name: 'More message actions' }).click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
      await expect(question).toHaveCount(0)
      await expect(bar).toHaveCount(0)
    })
  }

  test('a direct message reply goes to its message and says when it is deleted', { tag: '@core' }, async ({ page }) => {
    const channelId = 'dm-reply'
    const state = createMockCoreState({
      friends: buildFriends(1),
      dmChannels: [{ id: channelId, peer_id: 'friend-01', peer_username: 'Friend 01', peer_avatar_url: null, peer_status: 'online', unread_count: 0, last_message_at: null, pinned_at: null, is_pinned: false }],
      dmMessagesByChannelId: { [channelId]: history(channelId) },
    })
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/social')
    await page.getByRole('button', { name: /^Open DM with/ }).click()
    await expectReplyJumpAndDeletion(page)
    await page.getByRole('button', { name: 'Jump to latest messages' }).click()
    await expect(page.locator('[data-message-id="answer"]').getByText('Deleted message')).toBeVisible()
  })
})
