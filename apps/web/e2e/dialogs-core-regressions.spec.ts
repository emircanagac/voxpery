import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

async function openServer(page: Page) {
  const server = buildCoreServer()
  const members = buildCoreMembers()
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: members },
  })
  await installMockCoreApi(page, state)
  await page.goto('/servers')
  return { server, state, other: members.find((member) => member.user_id !== state.user.id)! }
}

test('creates a channel in a category that is typed or picked', { tag: '@core' }, async ({ page }) => {
  const { server, state } = await openServer(page)
  const dialog = page.getByRole('dialog', { name: 'Create a channel' })
  const name = dialog.getByRole('textbox', { name: 'Channel name' })
  const create = async (channel: string, category: string) => {
    await dialog.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(state.channelsByServerId[server.id].find((entry) => entry.name === channel)?.category).toBe(category)
  }

  await page.getByRole('button', { name: 'Create channel in GENERAL' }).click()
  await expect(name).toBeFocused()
  await name.fill('screenshots')
  await create('screenshots', 'GENERAL')

  await page.getByRole('button', { name: 'Create channel in GENERAL' }).click()
  await dialog.getByRole('button', { name: 'New category' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Name of the new category' })).toBeFocused()
  await name.fill('raid')
  await dialog.getByRole('button', { name: 'Create channel', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Category name is required.')
  await dialog.getByRole('textbox', { name: 'Name of the new category' }).fill('Raids')
  await create('raid', 'Raids')

  // The name of a category that exists in other letters does not make a second one.
  await page.getByRole('button', { name: 'Create channel in Raids' }).click()
  await dialog.getByRole('button', { name: 'New category' }).click()
  await dialog.getByRole('textbox', { name: 'Name of the new category' }).fill('general')
  await name.fill('memes')
  await create('memes', 'GENERAL')
})

test('keeps what was typed when creating a server with a picture fails', { tag: '@core' }, async ({ page }) => {
  await openServer(page)
  const sent: Record<string, unknown>[] = []
  await page.route('**/api/servers', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent.push(route.request().postDataJSON())
    if (sent.length === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Could not store the picture' }) })
    return route.fallback()
  })
  await page.getByRole('button', { name: 'Add a server', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Create a server' }).click()
  const dialog = page.getByRole('dialog', { name: 'Create your server' })
  await dialog.getByRole('textbox', { name: 'Server name' }).fill('Campfire Crew')
  await dialog.getByRole('textbox', { name: 'Description' }).fill('Friday nights')

  const picker = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Choose a server picture' }).click()
  await (await picker).setFiles('src/assets/voxpery.png')
  await page.getByRole('dialog', { name: 'Server picture' }).getByRole('button', { name: 'Save photo' }).click()

  const preview = dialog.getByRole('region', { name: 'Friends will see' })
  await expect(preview).toContainText('Campfire Crew')
  await expect(preview).toContainText('Friday nights')
  await expect(preview.locator('.invite-server__picture img')).toHaveAttribute('src', /^data:image\//)
  await dialog.getByRole('button', { name: 'Create server' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Server name' })).toHaveValue('Campfire Crew')
  await dialog.getByRole('button', { name: 'Create server' }).click()
  await expect(dialog).toHaveCount(0)
  expect(sent[1].icon_url).toMatch(/^data:image\//)
  // The same request again, so that no second server can come of it.
  expect(sent[1]).toEqual(sent[0])
})

for (const action of [
  { item: 'Time out…', title: 'Time out', submit: 'Time out for 24 hours', path: '/timeout', result: 'cannot write or talk until the time is up' },
  { item: 'Kick from server…', title: 'Kick', submit: 'Kick from server', path: '', result: 'can join again with an invite' },
  { item: 'Ban…', title: 'Ban', submit: 'Ban from server', path: '/ban', result: 'cannot join again until the ban is lifted' },
]) {
  test(`says what "${action.submit}" does and sends the reason`, { tag: '@core' }, async ({ page }) => {
    const { other } = await openServer(page)
    let sent: Record<string, unknown> | null = null
    await page.route(`**/members/${other.user_id}${action.path}`, async (route) => {
      sent = route.request().postDataJSON()
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: 'ok' }) })
    })
    await page.locator('.member-item', { hasText: other.username }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: action.item }).click()
    const dialog = page.getByRole('dialog', { name: `${action.title} ${other.username}?` })
    await expect(dialog.locator('.person-card')).toContainText(other.username)
    await expect(dialog).toContainText(action.result)
    if (action.path === '/timeout') await dialog.getByRole('radio', { name: '24 hours' }).click()
    await dialog.getByRole('button', { name: 'Insults' }).click()
    await expect(dialog.getByRole('textbox', { name: 'Reason' })).toHaveValue('Insults')
    await dialog.getByRole('button', { name: action.submit, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(sent).toMatchObject(action.path === '/timeout' ? { duration_minutes: 1440, reason: 'Insults' } : { reason: 'Insults' })
  })
}
