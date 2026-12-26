import type { SettingsSection } from './components/userSettingsShared'

export const OPEN_USER_SETTINGS_EVENT = 'voxpery-open-user-settings'

/** Opens the user settings at a section, from anywhere in the app. */
export function openUserSettings(section: SettingsSection) {
  window.dispatchEvent(new CustomEvent<SettingsSection>(OPEN_USER_SETTINGS_EVENT, { detail: section }))
}
