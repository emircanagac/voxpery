import type { Locator } from '@playwright/test'

/** Opens a section of a settings window: beside the others on wide screens, from the list on phones. */
export async function openSettingsSection(settings: Locator, section: string) {
  const back = settings.locator('.settings-window__back')
  if (await back.isVisible()) await back.click()
  // A row of the phone list also says its value ("Appearance Default").
  await settings.locator('nav').getByRole('button', { name: new RegExp(`^${section}`) }).click()
}

/** Leaves the open section on a phone, then closes the window. */
export async function closeSettings(settings: Locator) {
  await settings.locator('.settings-window__close').click()
}
