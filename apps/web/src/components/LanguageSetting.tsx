import { getLanguage, LANGUAGE_STORAGE_KEY, t, type Language } from '../i18n'
import { Languages } from 'lucide-react'
import { SettingsBox, SettingsRow, SettingsSegmented } from './settings/SettingsParts'

// Each language is named in itself. A new language also needs its loader in i18n.ts.
const LANGUAGE_OPTIONS: ReadonlyArray<{ id: Language; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'tr', label: 'Türkçe' },
]

/** Stores the choice on this device and reloads, so every screen shows the new language. */
function chooseLanguage(next: Language) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next)
  } catch {
    return // Without storage the choice could not survive the reload.
  }
  window.location.reload()
}

/** Appearance setting for the interface language; choosing one reloads the page in it. */
export default function LanguageSetting() {
  const current = getLanguage()
  return (
    <SettingsBox>
      <SettingsRow
        icon={<Languages size={18} />}
        title={t('Language')}
        description={t('Menus, buttons and notices. The page reloads.')}
        wrapControl
      >
        <SettingsSegmented
          label={t('Language')}
          value={current}
          options={LANGUAGE_OPTIONS.map(({ id, label }) => ({ value: id, label, lang: id }))}
          onChange={chooseLanguage}
        />
      </SettingsRow>
    </SettingsBox>
  )
}
