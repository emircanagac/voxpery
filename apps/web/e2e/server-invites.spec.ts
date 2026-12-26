import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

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
