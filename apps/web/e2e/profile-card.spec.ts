import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

const BANNER = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><rect width="600" height="200" fill="#b8532f"/></svg>')

async function openCard(page: Page, { note, theme, banner = true }: { note: string; theme?: string; banner?: boolean }) {
  const server = buildCoreServer()
  const members = buildCoreMembers()
  const peer = members[1]
  Object.assign(peer, {
    banner_url: banner ? '/api/images/users/peer/banner?v=1' : null,
    about_me: 'Weekend player. '.repeat(12).slice(0, 190),
    roles: ['Events', 'Raid', 'Artist', 'VIP', 'Support', 'Writer'],
    account_created_at: '2025-01-03T12:00:00.000Z',
    server_joined_at: '2025-02-04T12:00:00.000Z',
  })
  if (theme) await page.addInitScript((value) => localStorage.setItem('voxpery-settings-theme', value), theme)
  await installMockCoreApi(page, createMockCoreState({
    servers: [server], channelsByServerId: { [server.id]: buildCoreChannels(server.id) }, membersByServerId: { [server.id]: members }, friends: [],
  }))
  await page.route('**/api/images/users/peer/banner*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: BANNER }))
  await page.route(`**/api/users/${peer.user_id}/note`, (route) => route.fulfill({ json: { note, updated_at: null } }))
  await page.goto('/servers')
  const member = page.getByRole('button', { name: `View profile for ${peer.username}` })
  await member.focus()
  await member.press('Enter')
  const card = page.getByRole('dialog', { name: peer.username })
  const field = card.getByRole('textbox', { name: 'Your note' })
  await expect(field).toHaveValue(note)
  return { card, field, body: card.locator('.member-profile-body') }
}

const scrolls = (element: Element) => element.scrollHeight > element.clientHeight + 1

test.describe('profile card', () => {
  for (const theme of [undefined, 'light']) {
    test(`shows a full profile without scrolling on a small laptop (${theme ?? 'default'} theme)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1366, height: 768 })
      const { card, body } = await openCard(page, { note: 'Hosts game night.', theme })
      expect(await body.evaluate(scrolls)).toBe(false)
      const box = (await card.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(768)
      await page.screenshot({ path: testInfo.outputPath(`card-${theme ?? 'default'}.png`), animations: 'disabled' })
    })
  }

  test('keeps the top in place and scrolls the rest in a low window', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1100, height: 420 })
    const { card, field } = await openCard(page, { note: 'Hosts game night.' })
    await field.scrollIntoViewIfNeeded()
    // Scrolling stops on whole pixels, so an edge may miss by a fraction of one.
    await expect(field).toBeInViewport({ ratio: 0.98 })
    await expect(card.getByRole('button', { name: 'Close profile' })).toBeInViewport({ ratio: 1 })
    await expect(card.locator('.member-profile-username')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath('card-low.png'), animations: 'disabled' })
  })

  test('limits a long note and scrolls it inside its box', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    const { card, field } = await openCard(page, { note: 'Long note. '.repeat(90), banner: false })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(field).toHaveCSS('resize', 'none')
    expect((await field.boundingBox())!.height).toBeLessThanOrEqual(103)
    expect(await field.evaluate(scrolls)).toBe(true)
    await expect(card.getByText('Only you can see this note.')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath('card-phone.png'), animations: 'disabled' })
  })
})
