import { getLanguage, LANGUAGE_STORAGE_KEY, t, type Language } from '../i18n'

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
    <div className="appearance-group appearance-setting-row language-setting">
      <div className="theme-settings-copy">
        <strong id="language-setting-title">{t('Language')}</strong>
        <span>{t('Menus, buttons and notices. Messages stay as they were written. The page reloads; saved on this device.')}</span>
      </div>
      <div className="theme-mode-control" role="radiogroup" aria-labelledby="language-setting-title">
        {LANGUAGE_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            lang={option.id}
            aria-checked={current === option.id}
            aria-pressed={current === option.id}
            onClick={() => {
              if (option.id !== current) chooseLanguage(option.id)
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}
