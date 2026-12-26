import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

test('goes back to login from the password pages with the keyboard', async ({ page }) => {
  for (const passwordReset of [true, false]) {
    const state = createMockCoreState({ authenticated: false })
    state.features = { ...state.features, password_reset_enabled: passwordReset }
    await installMockCoreApi(page, state)
    for (const path of ['/forgot-password', '/reset-password?token=test']) {
      await page.goto(path)
      await page.getByRole('link', { name: 'Back to Login' }).focus()
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(/\/login$/)
      await page.waitForLoadState('networkidle')
    }
  }
})

test('tells screen readers about the username hint and the email verification result', async ({ page }) => {
  const state = createMockCoreState({ authenticated: false })
  await installMockCoreApi(page, state)
  await page.goto('/register')
  const username = page.getByRole('textbox', { name: 'Username' })
  await username.fill('ab')
  await expect(username).toHaveAccessibleDescription('At least 3 characters')
  await username.fill('ab c')
  await expect(username).toHaveAccessibleDescription('Only letters, numbers, underscores, and periods')
  await username.fill('abc')
  await expect(username).toHaveAccessibleDescription('')

  await page.goto('/verify-email')
  await expect(page.getByRole('status')).toHaveText('This verification link is missing a token.')
})

test('chooses a microphone with the keyboard alone', async ({ page }) => {
  await installMockCoreApi(page, createMockCoreState())
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/social')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const voice = page.getByRole('button', { name: 'Voice & Microphone' })
  await voice.click()
  await expect(voice).toHaveAttribute('aria-current', 'true')

  const trigger = page.locator('.settings-select').first()
  const list = page.getByRole('listbox', { name: 'Input device' })
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(list.getByRole('option', { selected: true })).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  const second = list.getByRole('option').nth(1)
  await expect(second).toBeFocused()
  const name = (await second.innerText()).trim()
  await page.keyboard.press('Enter')
  await expect(list).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveText(name)

  await page.keyboard.press('Enter')
  await expect(list.getByRole('option', { name })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(list).toHaveCount(0)
  await expect(trigger).not.toBeFocused()
  await expect(page.getByRole('dialog', { name: 'Settings' }).locator(':focus')).toHaveCount(1)
})

test('moves between the Safety tabs with the arrow keys', async ({ page }) => {
  const server = buildCoreServer()
  await installMockCoreApi(page, createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: buildCoreMembers() },
  }))
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/servers')
  await page.getByTitle('Server menu').click()
  await page.getByRole('menuitem', { name: 'Server Settings' }).click()
  await page.getByRole('button', { name: 'Safety', exact: true }).click()
  const tab = (name: string) => page.getByRole('tab', { name })
  await expect(tab('Reports')).toHaveAttribute('aria-selected', 'true')
  await tab('Reports').focus()
  await page.keyboard.press('ArrowRight')
  await expect(tab('AutoMod')).toBeFocused()
  await expect(page.getByRole('tabpanel', { name: 'AutoMod' })).toBeVisible()
  await page.keyboard.press('End')
  await expect(page.getByRole('tabpanel', { name: 'Bans' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(tab('Reports')).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(tab('Bans')).toHaveAttribute('aria-selected', 'true')
})

test('connects the custom color error to its box in Turkish', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('voxpery-settings-language', 'tr'))
  await installMockCoreApi(page, createMockCoreState())
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/social')
  await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
  await page.getByRole('button', { name: 'Görünüm' }).click()
  await page.getByRole('button', { name: 'Başka bir renk' }).click()
  const accent = page.locator('.theme-accent-picker .theme-accent-input')
  await accent.fill('#12')
  await accent.blur()
  await expect(accent).toHaveAccessibleDescription('Hex renkler altı rakamdan oluşur.')
})
