import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

const server = buildCoreServer({ id: 'server-ownership', name: 'Campfire Crew', invite_code: 'campfire' })

test('the owner offers the server to a member and can withdraw it', async ({ page }) => {
  await installMockCoreApi(page, createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: buildCoreMembers() },
  }))
  await page.goto('/servers')
  // Leaving as the owner leads to the transfer.
  await page.locator('.server-sidebar').getByRole('button', { name: 'Campfire Crew', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Leave server…' }).click()
  await page.getByRole('button', { name: 'Open Server Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Server settings', exact: true })

  const pick = settings.getByRole('combobox', { name: 'New owner' })
  await expect(settings.getByRole('button', { name: 'Transfer…' })).toBeDisabled()
  await expect(pick.getByRole('option')).toHaveText(['Choose a member', 'Friend 01'])
  await pick.selectOption('friend-01')
  await settings.getByRole('button', { name: 'Transfer…' }).click()
  const confirm = page.getByRole('dialog', { name: 'Transfer ownership' })
  await expect(confirm).toContainText('Friend 01 gets full control of Campfire Crew once they accept.')
  await confirm.getByLabel('Current password').fill('wrong')
  await confirm.getByRole('button', { name: 'Send offer' }).click()
  await expect(confirm.getByRole('alert')).toHaveText('Current password is incorrect')
  await confirm.getByLabel('Current password').fill('correct-password')
  await page.keyboard.press('Enter')
  await expect(confirm).toHaveCount(0)
  await expect(settings.getByRole('status')).toContainText('Waiting for Friend 01 to accept.7 days left')

  await settings.getByRole('button', { name: 'Withdraw offer' }).click()
  await expect(pick).toBeVisible()
})

test('a member finds the offer under Requests and takes the server over', async ({ page }) => {
  await installMockCoreApi(page, createMockCoreState({
    incomingRequests: [],
    ownershipOffers: [{
      server_id: server.id, server_name: server.name, server_icon_url: null, from_user_id: 'friend-01', from_username: 'Friend 01',
      created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 6 * 86_400_000).toISOString(),
    }],
  }))
  await page.goto('/social')
  await expect(page.getByText('Friend 01 wants to give you Campfire Crew')).toBeVisible()
  await page.getByRole('button', { name: 'Requests, 1 waiting for you' }).click()
  const offers = page.getByRole('region', { name: /Wants to give you a server/ })
  await expect(offers).toContainText('From Friend 01 · 6 days left')
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await offers.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expect(offers.getByRole('button', { name: 'Decline Campfire Crew' })).toBeInViewport()
  }
  await offers.getByRole('button', { name: 'Accept Campfire Crew' }).click()
  await page.getByRole('dialog', { name: 'Take over Campfire Crew' }).getByRole('button', { name: 'Take over' }).click()
  await expect(page.getByText('You own Campfire Crew now')).toBeVisible()
  await expect(offers).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Requests', exact: true })).toBeVisible()
})
