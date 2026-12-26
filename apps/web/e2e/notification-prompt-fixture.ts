import { expect, type Page } from '@playwright/test'
import { closeSettings, openSettingsSection } from './settings-navigation'

export async function installMockNotificationPermission(page: Page) {
  await page.clock.install()
  await page.addInitScript(() => {
    let permission: NotificationPermission = 'default'
    Reflect.set(window, '__notificationRequests', 0)
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: {
        get permission() { return permission },
        requestPermission: async () => {
          Reflect.set(window, '__notificationRequests', Reflect.get(window, '__notificationRequests') + 1)
          permission = 'granted'
          return permission
        },
      },
    })
  })
}

export async function enableNotificationsFromSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await openSettingsSection(settings, 'Communication')
  expect(await page.evaluate(() => Reflect.get(window, '__notificationRequests'))).toBe(0)
  const toggle = settings.getByRole('switch', { name: 'Browser notifications', exact: true })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  expect(await page.evaluate(() => Reflect.get(window, '__notificationRequests'))).toBe(1)
  expect(await page.evaluate(() => localStorage.getItem('voxpery-settings-push-enabled'))).toBe('1')
  expect(await page.evaluate(() => localStorage.getItem('voxpery-settings-push-explicit'))).toBe('1')
  await closeSettings(settings)
}
