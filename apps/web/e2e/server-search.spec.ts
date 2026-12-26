import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const channels = buildCoreChannels('s1')
const [general, announcements] = channels.filter((channel) => channel.channel_type === 'text')
const voice = channels.find((channel) => channel.channel_type === 'voice')!

test('a search covers the whole server and its results open in their own channel', async ({ page }) => {
  await installMockCoreApi(page, createMockCoreState({
    servers: [buildCoreServer({ id: 's1', name: 'Campfire Crew' })],
    channelsByServerId: { s1: channels },
    membersByServerId: { s1: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [buildServerMessage(general.id, 'Are you in on Friday?')],
      [announcements.id]: [buildServerMessage(announcements.id, 'Friday at 21:00, same map as last week?')],
      [voice.id]: [buildServerMessage(voice.id, 'My mic is broken until Friday')],
    },
  }))
  const searches: string[] = []
  page.on('request', (request) => { if (request.url().includes('/search?')) searches.push(new URL(request.url()).pathname + new URL(request.url()).search) })
  await page.goto('/servers')
  await page.getByRole('button', { name: 'Search in conversation' }).click()
  await page.getByRole('textbox', { name: 'Search messages' }).fill('friday')
  const results = page.getByRole('complementary', { name: 'Search results' })
  await expect(results.getByRole('listitem')).toHaveCount(1)

  await results.getByRole('button', { name: 'Whole server' }).click()
  await expect(results.getByRole('listitem')).toHaveCount(3)
  await expect(results).toContainText('“friday” in Campfire Crew')
  await expect(results.locator('mark')).toHaveText(['Friday', 'Friday', 'Friday'])
  await results.getByRole('button', { name: 'Any time' }).click()
  await page.getByRole('menuitemradio', { name: 'Last 7 days' }).click()
  await expect.poll(() => searches.at(-1)).toBe('/api/messages/servers/s1/search?q=friday&limit=101&days=7')

  // The keyboard reaches a result; the search stays open beside the other channel.
  await results.getByRole('button', { name: new RegExp(`#${announcements.name}`) }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: announcements.name })).toBeVisible()
  await expect(page.locator('.chat-messages .message-highlight-jump')).toContainText('Friday at 21:00')
  await expect(results.getByRole('listitem')).toHaveCount(3)

  await results.getByRole('button', { name: new RegExp(voice.name) }).click()
  await expect(page.locator('.chat-area--voice-chat .chat-messages')).toContainText('My mic is broken until Friday')
})
