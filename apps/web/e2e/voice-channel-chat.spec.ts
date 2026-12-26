import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const channels = buildCoreChannels('s1')
const voice = channels.find((channel) => channel.channel_type === 'voice')!

function buildState(channelList = channels) {
  return createMockCoreState({
    servers: [buildCoreServer({ id: 's1', name: 'Campfire Crew' })],
    channelsByServerId: { s1: channelList },
    membersByServerId: { s1: buildCoreMembers() },
    messagesByChannelId: {
      [voice.id]: [
        buildServerMessage(voice.id, 'The map we play next', { id: 'v1' }),
        buildServerMessage(voice.id, 'Got it, loading', { id: 'v2' }),
      ],
    },
    notificationState: {
      channels: [{ channel_id: voice.id, server_id: 's1', unread_count: 2, mention_count: 0 }],
      muted_server_ids: [],
      muted_channel_ids: [],
    },
  })
}

const openVoiceLink = `/servers/s1/${voice.id}`

test('a voice channel has its own chat, read and written without joining', async ({ page }) => {
  await installMockCoreApi(page, buildState())
  const loads: string[] = []
  page.on('request', (request) => { if (request.method() === 'GET' && request.url().includes(`/api/messages/${voice.id}`)) loads.push(request.url()) })
  await page.goto('/servers')
  await expect(page.getByRole('button', { name: `Voice channel ${voice.name}` }).getByLabel('2 unread messages')).toBeVisible()

  // Looking at the channel loads nothing and leaves the messages unread.
  await page.goto(openVoiceLink)
  await expect(page.getByRole('button', { name: 'Join voice', exact: true })).toBeVisible()
  const open = page.getByRole('button', { name: 'Open chat, 2 unread messages' })
  await expect(open).toBeVisible()
  expect(loads).toEqual([])

  await expect(page.locator('.member-sidebar')).toBeVisible()
  await open.click()
  const chat = page.locator('.chat-area--voice-chat')
  await expect(chat.getByText('Got it, loading')).toBeVisible()
  await expect(page.locator('.member-sidebar')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Join voice', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: `Voice channel ${voice.name}` }).getByLabel(/unread/)).toHaveCount(0)

  await chat.getByRole('textbox', { name: `Message ${voice.name}` }).fill('My mic is off, I will type here')
  await page.keyboard.press('Enter')
  await expect(chat.locator('.message', { hasText: 'My mic is off, I will type here' })).toBeVisible()
  await expect(page.locator('.active-call-bar')).toHaveCount(0)

  await chat.getByRole('button', { name: 'Search in conversation' }).click()
  await chat.getByRole('textbox', { name: 'Search messages' }).fill('map')
  await expect(chat.locator('.chat-search-panel').getByText('The map we play next')).toBeVisible()
  await chat.locator('.chat-header').getByRole('button', { name: 'Close search' }).click()

  // The member button gives the place back to the list.
  await page.getByRole('button', { name: 'Show member list' }).click()
  await expect(chat).toHaveCount(0)
  await expect(page.locator('.member-sidebar')).toBeVisible()
})

test('the row of a voice channel opens its chat, and a message link leads into it', async ({ page }) => {
  await installMockCoreApi(page, buildState())
  await page.goto('/servers')
  await page.getByRole('button', { name: `Voice channel ${voice.name}` }).hover()
  await page.getByRole('button', { name: `Open the chat of ${voice.name}` }).click()
  await expect(page.locator('.chat-area--voice-chat').getByText('Got it, loading')).toBeVisible()
  await expect(page.locator('.active-call-bar')).toHaveCount(0)
  await page.getByRole('button', { name: 'Close chat' }).first().click()
  await expect(page.locator('.chat-area--voice-chat')).toHaveCount(0)

  await page.goto(`${openVoiceLink}/v1`)
  await expect(page.locator('.chat-area--voice-chat').getByText('The map we play next')).toBeVisible()
})

test('without the permission to send, the chat is read only', async ({ page }) => {
  const readOnly = channels.map((channel) => channel.id === voice.id ? { ...channel, my_permissions: 1 | (1 << 10) } : channel)
  await installMockCoreApi(page, buildState(readOnly))
  await page.goto(openVoiceLink)
  await page.getByRole('button', { name: /Open chat/ }).click()
  await expect(page.getByRole('textbox', { name: `Message ${voice.name}` })).toBeDisabled()
})

test('on a phone the chat covers the channel and closing it brings the channel back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installMockCoreApi(page, buildState())
  await page.goto(openVoiceLink)
  await page.getByRole('button', { name: /Open chat/ }).click()
  const chat = page.locator('.chat-area--voice-chat')
  await expect(chat.getByText('Got it, loading')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Join voice', exact: true })).toHaveCount(0)
  const box = (await chat.boundingBox())!
  expect(box.x + box.width).toBeGreaterThan(385)
  await chat.getByRole('button', { name: 'Close chat' }).click()
  await expect(page.getByRole('button', { name: 'Join voice', exact: true })).toBeVisible()
})
