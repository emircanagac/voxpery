import { expect, test } from '@playwright/test'
import { createMockCoreState, installMockCoreApi } from './mock-core-api'
import { openSettingsSection } from './settings-navigation'

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

test.describe('Security settings @core', () => {
  test('lists where the account is signed in and signs the other devices out', async ({ page }) => {
    const state = createMockCoreState()
    state.sessions.push(
      { id: '00000000-0000-4000-8000-00000000a002', client: 'app', platform: 'windows', current: false, active: false, created_at: '2026-09-24T09:00:00Z', last_used_at: hoursAgo(2) },
      { id: '00000000-0000-4000-8000-00000000a003', client: 'safari', platform: 'iphone', current: false, active: true, created_at: '2026-09-19T09:00:00Z', last_used_at: hoursAgo(0) },
      { id: '00000000-0000-4000-8000-00000000a004', client: 'firefox', platform: 'linux', current: false, active: false, created_at: '2026-09-06T09:00:00Z', last_used_at: '2026-09-20T12:00:00Z' },
    )
    await installMockCoreApi(page, state)
    await page.goto('/social')
    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.locator('.user-settings-modal')
    await openSettingsSection(settings, 'Security')

    const box = settings.getByRole('region', { name: 'Where you are signed in' })
    const row = (name: string) => box.locator('.settings-row', { hasText: name })
    await expect(row('Chrome on Windows')).toContainText('This device')
    await expect(row('Chrome on Windows')).toContainText('Active now · Signed in on Sep 28, 2026')
    await expect(row('Chrome on Windows').getByRole('button')).toHaveCount(0)
    await expect(row('Voxpery app on Windows')).toContainText('Active 2 hours ago')
    await expect(row('Firefox on Linux')).toContainText('Active on Sep 20, 2026')
    await expect(box.locator('.settings-badge')).toHaveCount(1)

    await box.getByRole('button', { name: 'Sign out Safari on iPhone' }).click()
    await expect(row('Safari on iPhone')).toHaveCount(0)
    await expect(page.getByText('Safari on iPhone is signed out.')).toBeVisible()
    expect(state.sessions).toHaveLength(3)

    await box.getByRole('button', { name: 'Sign out all others' }).click()
    const question = page.getByRole('dialog', { name: 'Sign out all other devices?' })
    await question.getByRole('button', { name: 'Cancel' }).click()
    expect(state.sessions).toHaveLength(3)
    await box.getByRole('button', { name: 'Sign out all others' }).click()
    await question.getByRole('button', { name: 'Sign out all others' }).click()
    await expect(box.locator('.settings-row')).toHaveCount(1)
    await expect(box.getByRole('button', { name: 'Sign out all others' })).toHaveCount(0)
    expect(state.sessions.map((session) => session.client)).toEqual(['chrome'])
  })

  test('says when the devices could not be loaded and tries again', async ({ page }) => {
    const state = createMockCoreState()
    await installMockCoreApi(page, state)
    let fail = true
    await page.route('**/api/auth/sessions', (route) => fail
      ? route.fulfill({ status: 503, json: { error: 'Service temporarily unavailable' } })
      : route.fallback())
    await page.goto('/social')
    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.locator('.user-settings-modal')
    await openSettingsSection(settings, 'Security')
    await expect(settings.getByText('Could not load your devices')).toBeVisible()
    fail = false
    await settings.getByRole('button', { name: 'Try again' }).click()
    await expect(settings.getByText('Chrome on Windows')).toBeVisible()
  })
})
