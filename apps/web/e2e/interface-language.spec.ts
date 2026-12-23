import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

const LANGUAGE_KEY = 'voxpery-settings-language'

test.describe('interface language', () => {
  test('switches to Turkish from Appearance and back to English', { tag: '@core' }, async ({ page }) => {
    const server = buildCoreServer({ id: 'lang-server', name: 'Kurtlar' })
    await installMockCoreApi(page, createMockCoreState({
      servers: [server],
      channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
      membersByServerId: { [server.id]: buildCoreMembers() },
    }))
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.goto('/social')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Appearance', exact: true }).click()
    const languages = page.getByRole('radiogroup', { name: 'Language' })
    await expect(languages.getByRole('radio', { name: 'English' })).toHaveAttribute('aria-checked', 'true')
    await languages.getByRole('radio', { name: 'Türkçe' }).click()

    // The page reloads in Turkish and keeps the choice.
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr')
    expect(await page.evaluate((key) => localStorage.getItem(key), LANGUAGE_KEY)).toBe('tr')
    await expect(page.getByRole('button', { name: 'Ayarlar', exact: true })).toBeVisible()
    await expect(page.getByText('Arkadaş Ekle').first()).toBeVisible()

    await page.goto(`/servers/${server.id}`)
    await expect(page.getByRole('navigation', { name: 'Kanallar' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: /mesaj gönder/ })).toBeVisible()

    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Görünüm', exact: true }).click()
    const diller = page.getByRole('radiogroup', { name: 'Dil' })
    await expect(diller.getByRole('radio', { name: 'Türkçe' })).toHaveAttribute('aria-checked', 'true')
    await diller.getByRole('radio', { name: 'English' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  })

  test('follows a Turkish browser until a language is chosen', { tag: '@core' }, async ({ browser }) => {
    const context = await browser.newContext({ locale: 'tr-TR' })
    const page = await context.newPage()
    await installMockCoreApi(page, createMockCoreState())
    await page.goto('/social')
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr')
    await expect(page.getByRole('button', { name: 'Ayarlar', exact: true })).toBeVisible()
    await context.close()
  })

  test('names dialogs, emoji categories and presence in Turkish', async ({ page }) => {
    const server = buildCoreServer({ id: 'lang-server', name: 'Kurtlar' })
    await installMockCoreApi(page, createMockCoreState({
      servers: [server],
      channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
      membersByServerId: { [server.id]: buildCoreMembers() },
    }))
    await page.addInitScript((key) => localStorage.setItem(key, 'tr'), LANGUAGE_KEY)
    await page.goto(`/servers/${server.id}`)

    await page.getByRole('button', { name: 'Emoji ve GIF' }).click()
    await expect(page.getByRole('button', { name: 'Yiyecek ve içecek' })).toBeVisible()
    await page.keyboard.press('Escape')

    await page.locator('.member-item', { hasText: 'Friend 01' }).click()
    await expect(page.locator('.member-profile-status')).toHaveText('ÇEVRİMİÇİ')
    await page.keyboard.press('Escape')

    await page.getByTitle('Kanal oluştur').first().click()
    await expect(page.getByRole('dialog', { name: 'Kanal Oluştur' })).toBeVisible()
  })
})
