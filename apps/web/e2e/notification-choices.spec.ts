import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, createMockCoreState, installMockCoreApi } from './mock-core-api'

const servers = [buildCoreServer({ id: 's1', name: 'Campfire Crew' }), buildCoreServer({ id: 's2', name: 'Movie Night', invite_code: 'movies' })]
const channels = { s1: buildCoreChannels('s1'), s2: buildCoreChannels('s2') }
const textChannel = channels.s2.find((channel) => channel.channel_type === 'text')!

function buildState() {
  const friend = buildFriends(1)[0]!
  return createMockCoreState({
    servers,
    channelsByServerId: channels,
    membersByServerId: { s1: buildCoreMembers(), s2: buildCoreMembers() },
    friends: [friend],
    incomingRequests: [],
    dmChannels: [{ id: 'dm1', peer_id: friend.id, peer_username: friend.username, peer_status: 'online', unread_count: 3 }] as never,
    notificationState: {
      channels: [{ channel_id: textChannel.id, server_id: 's2', unread_count: 5, mention_count: 0 }],
      muted_server_ids: [],
      muted_channel_ids: [],
    },
  })
}

test('a server has its own notification choice, a timed mute and one tap to mark it read', async ({ page }) => {
  await page.clock.install()
  const state = buildState()
  await installMockCoreApi(page, state)
  await page.goto('/servers')
  const other = page.locator('.server-icon[data-server-id="s2"]')
  const menu = page.getByRole('menu', { name: 'Actions for Movie Night' })
  const badge = page.locator('[data-item-id="s2"]').getByRole('img', { name: '5 unread messages' })
  await expect(badge).toBeVisible()

  await other.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Notifications' }).click()
  await expect(page.getByRole('menuitemradio', { name: /Same as my settings/ })).toBeChecked()
  await page.getByRole('menuitemradio', { name: 'All messages' }).click()
  await expect.poll(() => state.notificationState.server_levels).toEqual({ s2: 'all' })
  await page.locator('.server-icon[data-server-id="s1"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Notifications' }).click()
  await expect(page.getByRole('menuitemradio', { name: /Same as my settings/ })).toBeChecked()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await other.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Mute server' }).click()
  await page.getByRole('menuitem', { name: 'For 1 hour' }).click()
  await expect(other).toHaveClass(/is-muted/)
  await expect(badge).toHaveCount(0)
  await other.click({ button: 'right' })
  await expect(menu.getByRole('menuitem', { name: /Unmute server.*Muted until/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // The hour passes without anyone touching the app; its unread messages show again.
  state.notificationState = { ...state.notificationState, muted_server_ids: [], mute_seconds_left: {} }
  await page.clock.fastForward('01:00:01')
  await expect(other).not.toHaveClass(/is-muted/)
  await expect(badge).toBeVisible()

  await other.click({ button: 'right' })
  await menu.getByRole('menuitem', { name: 'Mark all as read' }).click()
  await expect(badge).toHaveCount(0)
  await expect.poll(() => state.notificationState.channels).toEqual([])
  await other.click({ button: 'right' })
  await expect(menu.getByRole('menuitem', { name: 'Mark all as read' })).toBeDisabled()
})

test('a muted conversation keeps its count and says that it is muted', async ({ page }) => {
  const state = buildState()
  await installMockCoreApi(page, state)
  await page.goto('/social')
  const row = page.locator('.social-dm-item').first()
  await expect(row.getByText('3', { exact: true })).toBeVisible()
  const homeBadge = page.getByLabel('3 unread', { exact: true })
  await expect(homeBadge).toBeVisible()

  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mute conversation' }).click()
  await page.getByRole('menuitem', { name: 'Until I turn it back on' }).click()
  await expect(row.getByRole('img', { name: 'Muted conversation' })).toBeVisible()
  await expect(row.getByText('3', { exact: true })).toBeVisible()
  await expect(homeBadge).toHaveCount(0)
  expect(state.notificationState.muted_dm_channel_ids).toEqual(['dm1'])

  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mark as read' }).click()
  await expect(row.getByText('3', { exact: true })).toHaveCount(0)
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Unmute conversation' }).click()
  await expect(row.getByRole('img', { name: 'Muted conversation' })).toHaveCount(0)
})

test('a voice channel tells when someone joins it, if asked to', async ({ page }) => {
  const state = buildState()
  const voiceChannel = channels.s1.find((channel) => channel.channel_type === 'voice')!
  await installMockCoreApi(page, state)
  await page.goto('/servers')
  const row = page.locator('.channel-item', { hasText: voiceChannel.name })
  const option = page.getByRole('menuitemcheckbox', { name: 'Tell me when someone joins' })
  await row.click({ button: 'right' })
  await expect(option).not.toBeChecked()
  await option.click()
  await expect.poll(() => state.notificationState.voice_join_channel_ids).toEqual([voiceChannel.id])
  await row.click({ button: 'right' })
  await expect(option).toBeChecked()
  await page.keyboard.press('Escape')

  await expect.poll(() => page.evaluate(async () => {
    const { useSocketStore } = await import('/src/stores/socket.ts' as string)
    return !!useSocketStore.getState().socket?.onmessage
  })).toBe(true)
  await page.evaluate(async ({ id, name }) => {
    const { useSocketStore } = await import('/src/stores/socket.ts' as string)
    const socket = useSocketStore.getState().socket
    socket.onmessage(new MessageEvent('message', { data: JSON.stringify({
      type: 'VoiceChannelJoined',
      data: {
        server_id: 's1', server_name: 'Campfire Crew', channel_id: id, channel_name: name,
        people: [{ user_id: 'luna', username: 'luna', avatar_url: null }],
      },
    }) }))
  }, voiceChannel)
  const card = page.getByRole('status').filter({ hasText: `luna is in ${voiceChannel.name}` })
  await expect(card).toContainText('Campfire Crew')
  await expect(card.getByRole('button', { name: 'Join' })).toBeVisible()
})
