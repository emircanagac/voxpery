import { expect, test, type Page } from '@playwright/test'
import { buildFriends, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const groupId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const at = (time: string) => `2026-01-15T${time}Z`

async function receive(page: Page, payload: object) {
  await page.evaluate((event) => {
    const sockets = (window as unknown as { __mockSockets?: Array<{ onmessage: ((event: MessageEvent) => void) | null }> }).__mockSockets ?? []
    const socket = sockets.at(-1)
    if (!socket?.onmessage) throw new Error('Application socket is not ready')
    socket.onmessage.call(socket, new MessageEvent('message', { data: JSON.stringify(event) }))
  }, payload)
}

async function openGroup(page: Page, options: { messages?: boolean } = {}) {
  const friends = buildFriends(2)
  const [first, second] = friends
  const say = (id: string, content: string, created_at: string) =>
    buildServerMessage(groupId, content, { id, created_at, author: { user_id: first.id, username: first.username, avatar_url: null } })
  const state = createMockCoreState({
    friends,
    dmChannels: [{
      id: groupId, peer_id: '00000000-0000-0000-0000-000000000000', peer_username: 'Weekend', peer_avatar_url: null, peer_status: 'offline',
      last_message_at: at('10:20:00'), unread_count: 0, pinned_at: null, is_pinned: false, is_group: true, name: 'Weekend', owner_id: first.id,
      members: [
        { id: first.id, username: first.username, avatar_url: null, status: 'online' },
        { id: 'user-local', username: 'localuser', avatar_url: null, status: 'online' },
      ],
      created_at: at('09:00:00'),
    }],
    dmMessagesByChannelId: {
      [groupId]: options.messages === false ? [] : [say('one', 'When do we meet?', at('10:00:00')), say('two', 'At eight then', at('10:02:00'))],
    },
    groupDmEvents: [
      { id: 'e1', kind: 'added', actor: first.username, member: second.username, new_owner: null, created_at: at('10:01:00') },
      { id: 'e2', kind: 'added', actor: first.username, member: 'can', new_owner: null, created_at: at('10:01:00.000001') },
      { id: 'e3', kind: 'left', actor: null, member: 'ece', new_owner: first.username, created_at: at('10:05:00') },
    ],
  })
  await installMockCoreApi(page, state)
  await page.goto('/social')
  await page.getByRole('button', { name: 'Open group Weekend', exact: true }).click()
  return { state, first, second }
}

test('a group shows who joined and left between its messages', async ({ page }) => {
  const { state, first, second } = await openGroup(page)
  const lines = page.locator('.group-event-line')
  await expect(lines).toHaveText([
    `${first.username} added ${second.username} and can to the group`,
    `ece left the group. ${first.username} is the new owner`,
  ])
  const top = async (text: string) => (await page.getByText(text).boundingBox())!.y
  expect(await top('When do we meet?')).toBeLessThan(await top('added'))
  expect(await top('added')).toBeLessThan(await top('At eight then'))
  expect(await top('At eight then')).toBeLessThan(await top('ece left'))
  // The line parts two messages of one person, so the name stands on both.
  await expect(page.locator('.message .message-author')).toHaveCount(2)

  // Another change arrives while the group is open and stays in view at the end.
  state.groupDmEvents!.push({ id: 'e4', kind: 'removed', actor: null, member: 'can', new_owner: null, created_at: at('10:06:00') })
  state.dmChannels[0].members!.push({ id: 'x', username: 'x', avatar_url: null, status: 'offline' })
  await receive(page, { type: 'DmChannelsUpdated', data: { channel_id: groupId } })
  await expect(lines.last()).toHaveText('can was removed from the group')
  await expect(lines.last()).toBeInViewport({ ratio: 1 })
})

test('a group without messages shows its lines too', async ({ page }) => {
  await openGroup(page, { messages: false })
  await expect(page.locator('.welcome-screen .group-event-line')).toHaveCount(2)
})

test('someone removed from the open group is told so', async ({ page }) => {
  const { state } = await openGroup(page)
  await expect(page.getByText('When do we meet?')).toBeVisible()
  state.dmChannels = []
  await receive(page, { type: 'DmGroupRemoved', data: { channel_id: groupId } })
  await receive(page, { type: 'DmChannelsUpdated', data: { channel_id: groupId } })
  await expect(page.getByText('You were removed from a group')).toBeVisible()
  await expect(page.getByText('You are no longer in “Weekend”.')).toBeVisible()
  await expect(page.getByText('When do we meet?')).toHaveCount(0)
})
