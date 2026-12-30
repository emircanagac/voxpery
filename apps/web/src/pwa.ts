import { getLanguage } from './i18n'
import { isTauri } from './secureStorage'

export function registerPwaServiceWorker(): void {
  if (!import.meta.env.PROD) return
  if (typeof window === 'undefined') return
  if (!('serviceWorker' in navigator)) return
  if (isTauri()) return

  window.addEventListener('load', () => {
    // The worker writes notifications while no page is open, so its address names the language.
    const language = getLanguage()
    navigator.serviceWorker
      .register(language === 'en' ? '/sw.js' : `/sw.js?lang=${language}`, { updateViaCache: 'none' })
      .then((registration) => registration.update())
      .catch(() => {
        // PWA support should never block the authenticated app shell.
      })
  })
}
