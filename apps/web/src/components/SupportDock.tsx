import type { MouseEvent } from 'react'
import { ArrowDownToLine, Heart, RefreshCw } from 'lucide-react'
import { detectDesktopPlatform } from '../desktopPlatform'
import { useDesktopUpdateInstall } from '../hooks/useDesktopUpdateInstall'
import { t } from '../i18n'
import { openExternalUrl } from '../openExternalUrl'
import { isTauri } from '../secureStorage'
import { useDesktopUpdateStore } from '../stores/desktopUpdate'
import { useToastStore } from '../stores/toast'
import DesktopAppPrompt from './DesktopAppPrompt'

const SUPPORT_URL = 'https://github.com/sponsors/emircanagac'

/**
 * The desktop app's update. It waits until the update is downloaded; on Linux, where that starts
 * with a click, it is offered as soon as it is found.
 */
function DesktopUpdateButton() {
  const { installing, statusLabel, install } = useDesktopUpdateInstall()
  const readyVersion = useDesktopUpdateStore((s) => s.readyVersion)
  const foundVersion = useDesktopUpdateStore((s) => s.result?.available ? s.result.version : null)
  const version = readyVersion ?? (installing || detectDesktopPlatform() === 'linux' ? foundVersion : null)
  if (!version) return null

  return (
    <button
      type="button"
      className="support-dock-action support-dock-action--update"
      onClick={() => void install()}
      disabled={installing}
      title={t('Install Voxpery {{version}}', { version })}
    >
      {readyVersion ? <RefreshCw size={16} aria-hidden="true" /> : <ArrowDownToLine size={16} aria-hidden="true" />}
      <span aria-live="polite">
        {installing ? statusLabel : readyVersion ? t('Restart to update') : t('Install {{version}}', { version })}
      </span>
    </button>
  )
}

function SupportLink() {
  const pushToast = useToastStore((state) => state.pushToast)

  const openLink = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    void openExternalUrl(SUPPORT_URL).catch(() => {
      pushToast({ level: 'error', title: t('Could not open {{label}}', { label: t('Support Voxpery') }), message: t('Please try again.') })
    })
  }

  return (
    <a className="support-dock-action support-dock-support" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" onClick={openLink}>
      <Heart size={16} aria-hidden="true" />
      <span>{t('Support Voxpery')}</span>
    </a>
  )
}

/** The bottom right corner: the desktop app (its download, or its update) above the support link. */
export default function SupportDock() {
  return (
    <footer className="support-dock" aria-label={t('Voxpery support')}>
      {isTauri() ? <DesktopUpdateButton /> : <DesktopAppPrompt />}
      <SupportLink />
    </footer>
  )
}
