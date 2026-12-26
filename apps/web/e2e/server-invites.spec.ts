import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, createMockCoreState, installMockCoreApi } from './mock-core-api'

const server = buildCoreServer({ id: 'server-invites', name: 'Campfire Crew', invite_code: 'campfire' })

test('creates, shows and removes invite links with a limit', async ({ page }) => {
  await installMockCoreApi(page, createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: buildCoreMembers() },
    invitesByServerId: {
      [server.id]: { invite_uses: 7, invites: [{ code: 'Kp4xTz90aL', created_at: new Date().toISOString(), expires_at: null, max_uses: 10, uses: 3 }] },
    },
  }))
  await page.goto('/servers')
  await page.getByTitle('Server menu').click()
  await page.getByRole('menuitem', { name: 'Server settings' }).click()
  const box = page.getByRole('dialog', { name: 'Server settings', exact: true }).getByRole('region', { name: 'Invite people' })
  await expect(box).toContainText('Never expires · 7 people joined')
  const links = box.getByRole('listitem')
  await expect(links).toHaveCount(1)
  await expect(links).toContainText('/invite/Kp4xTz90aL')
  await expect(links).toContainText('Never expires · 3 of 10 used')

  await box.getByLabel('Expires after').selectOption('30 minutes')
  await box.getByLabel('Who can use it').selectOption('1 person')
  await box.getByRole('button', { name: 'Create link' }).click()
  await expect(links).toHaveCount(2)
  await expect(links.first()).toContainText('30 minutes left · 0 of 1 used')
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 })
    if (width === 320) await page.getByRole('button', { name: /^Overview/ }).click()
    expect(await box.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
  await box.getByRole('button', { name: 'Remove link Kp4xTz90aL' }).click()
  await expect(links).toHaveCount(1)
  await expect(links).toContainText('/invite/limited-2')
})

test('says why an invite link no longer works', async ({ page }) => {
  await installMockCoreApi(page, createMockCoreState())
  await page.route('**/api/servers/invite/worn-out', (route) => route.fulfill({
    status: 404, json: { error: 'This invite link has expired. Ask for a new one.' },
  }))
  await page.goto('/invite/worn-out')
  await expect(page.getByRole('heading', { name: 'Invite unavailable' })).toBeVisible()
  await expect(page.getByText('This invite link has expired. Ask for a new one.')).toBeVisible()
  await page.goto('/invite/unknown-code')
  await expect(page.getByText('This invite may have expired or been removed. Ask for a new link.')).toBeVisible()
})

for (const width of [1366, 390]) {
  test(`sends the invite to a friend who is not in the server yet at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const server = buildCoreServer({ invite_code: 'crew-code' })
    // Friend 01 is a member already.
    const state = createMockCoreState({ servers: [server], channelsByServerId: { [server.id]: buildCoreChannels(server.id) }, friends: buildFriends(4) })
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    if (width < 620) await page.locator('.chat-header-channels-btn:visible').click()
    await page.getByTitle('Server menu').click()
    await page.getByRole('menuitem', { name: 'Invite people' }).click()
    const panel = page.getByRole('dialog', { name: 'Invite people' })
    await expect(panel.getByRole('listitem')).toHaveCount(3)
    await expect(panel.getByText('Friend 01')).toHaveCount(0)

    await page.route('**/api/dm/messages/dm-friend-03', (route) => route.fulfill({ status: 403, json: { error: 'Friend 03 accepts messages from friends only' } }))
    await panel.getByRole('button', { name: 'Send invite to Friend 03' }).click()
    await expect(panel.getByRole('alert')).toBeVisible()
    await panel.getByRole('button', { name: 'Send invite to Friend 02' }).click()
    await expect(panel.getByText('Sent', { exact: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Send invite to Friend 02' })).toHaveCount(0)
    const sent = state.dmMessagesByChannelId['dm-friend-02']
    expect(sent.map((message) => new URL(message.content).pathname)).toEqual(['/invite/crew-code'])
  })
}

test('invites a friend from their menu, and not into a server they are in', async ({ page }) => {
  const [night, day] = [buildCoreServer({ id: 'server-night', name: 'Night Crew', invite_code: 'night' }), buildCoreServer({ id: 'server-day', name: 'Day Crew', invite_code: 'day' })]
  const members = buildCoreMembers()
  const state = createMockCoreState({
    servers: [night, day], friends: buildFriends(1),
    membersByServerId: { [night.id]: members.filter((member) => member.user_id !== 'friend-01'), [day.id]: members },
  })
  await installMockCoreApi(page, state)
  await page.goto('/social')
  const inviteTo = async (name: string) => {
    await page.getByRole('button', { name: 'More actions for Friend 01' }).click()
    await page.getByRole('menuitem', { name: 'Invite to server' }).click()
    await page.getByRole('menuitem', { name }).click()
  }
  await inviteTo('Night Crew')
  await expect(page.getByText('Friend 01 got your invite to Night Crew.')).toBeVisible()
  await inviteTo('Day Crew')
  await expect(page.getByText('Friend 01 is already in Day Crew.')).toBeVisible()
  expect(state.dmMessagesByChannelId['dm-friend-01'].map((message) => new URL(message.content).pathname)).toEqual(['/invite/night'])
})
