import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, buildRequests, createMockCoreState, installMockCoreApi } from './mock-core-api'

/** Three friends: one in a voice channel the viewer sees, one online, one offline. */
async function openWithFriendInVoice(page: Page) {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const voice = channels.find((channel) => channel.channel_type === 'voice')!
  const friends = buildFriends(3)
  friends[2].status = 'offline'
  await installMockCoreApi(page, createMockCoreState({
    servers: [server], friends, channelsByServerId: { [server.id]: channels }, membersByServerId: { [server.id]: buildCoreMembers() },
  }))
  await page.goto('/social')
  const main = page.locator('.social-content--friends')
  await main.getByRole('button', { name: 'All', exact: true }).click()
  await page.evaluate(async ([serverId, channelId, friendId]) => {
    const fixture = '/e2e/social-activity-fixture.ts'
    const { installNavigationProbe, publishActivity } = await import(fixture)
    installNavigationProbe(null)
    publishActivity(serverId, channelId, [friendId])
  }, [server.id, voice.id, friends[0].id])
  return { main, voice, server }
}

test.describe('Friends page', () => {
  test('groups friends by where they are and joins a voice channel where Friend Activity is hidden', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    const { main, voice, server } = await openWithFriendInVoice(page)
    await expect(main.getByRole('heading', { level: 2 })).toHaveText(['In voice 1', 'Online 1', 'Offline 1'])
    const inVoice = main.getByRole('region', { name: 'In voice 1' })
    await expect(inVoice).toContainText(`${voice.name} · ${server.name}`)
    const join = inVoice.getByRole('button', { name: `Join ${voice.name}` })
    await expect(join).toBeHidden()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(join).toBeInViewport()
    await join.click()
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__activityJoinCalls'))).toEqual([voice.id])
  })

  test('names the shared server and the day on a request', async ({ page }) => {
    const incoming = buildRequests(2, 'incoming')
    incoming[0] = { ...incoming[0], mutual_server_name: 'Night Crew', created_at: new Date().toISOString() }
    incoming[1] = { ...incoming[1], created_at: new Date().toISOString() }
    await installMockCoreApi(page, createMockCoreState({ friends: [], incomingRequests: incoming, outgoingRequests: [] }))
    await page.goto('/social')
    await page.getByRole('button', { name: 'Requests, 2 waiting for you' }).click()
    const rows = page.locator('.request-row')
    await expect(rows.first()).toContainText('Also in Night Crew · today')
    await expect(rows.last().getByText('Today', { exact: true })).toBeVisible()
  })

  for (const width of [1366, 390]) {
    test(`welcomes someone without friends at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      const state = createMockCoreState({ servers: [], friends: [], incomingRequests: buildRequests(1, 'incoming'), outgoingRequests: [] })
      await installMockCoreApi(page, state)
      await page.goto('/social')
      const main = page.locator('.social-content--friends')
      await expect(main.getByRole('heading', { name: /^Welcome to Voxpery, / })).toBeVisible()
      await expect(page.locator('.voice-rooms-start:visible')).toHaveCount(0)
      expect(await main.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)

      await main.getByRole('button', { name: 'Enter invite' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await main.getByRole('button', { name: 'Create', exact: true }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await main.getByRole('button', { name: 'Add a friend' }).click()
      await expect(page.getByRole('textbox', { name: 'Friend username' })).toBeFocused()

      // The first friend replaces the welcome with the list.
      await page.getByRole('button', { name: 'Requests, 1 waiting for you' }).click()
      await page.getByRole('button', { name: 'Accept friend request from Request In 01' }).click()
      await page.getByRole('button', { name: 'All', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Message Request In 01', exact: true })).toBeVisible()
      await expect(page.locator('.friends-welcome')).toHaveCount(0)
    })
  }
})
