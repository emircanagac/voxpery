import { useRef, useState } from 'react'
import { ArrowDownToLine } from 'lucide-react'
import { releaseApi } from '../api/releases'
import { DESKTOP_PLATFORM_LABELS, detectDesktopPlatform } from '../desktopPlatform'
import { useCompactLayout } from '../hooks/useCompactLayout'
import { t } from '../i18n'
import { isTauri } from '../secureStorage'
import { VOXPERY_RELEASES_URL } from './userSettingsShared'

/**
 * Offers the desktop app to people who use Voxpery in a computer's browser, where the desktop app
 * shows its update button. Hidden on phones, in the desktop app and in an installed web app.
 */
export default function DesktopAppPrompt() {
  const isCompact = useCompactLayout()
  const [platform] = useState(() => detectDesktopPlatform())
  const [inApp] = useState(() => isTauri() || window.matchMedia('(display-mode: standalone)').matches)
  const [downloadUrl, setDownloadUrl] = useState(VOXPERY_RELEASES_URL)
  const requestedRef = useRef(false)

  if (inApp || isCompact || platform === 'unknown') return null

  // Asked only when the pointer or focus reaches the link, so showing it costs no request. Until the
  // answer arrives the link opens the release page, which lists every download.
  const loadDownloadUrl = () => {
    if (requestedRef.current) return
    requestedRef.current = true
    releaseApi.getLatest()
      .then((release) => {
        const url = release.downloads[platform]
        if (url) setDownloadUrl(url)
      })
      .catch(() => { requestedRef.current = false })
  }

  return (
    <div className="shell-update-dock shell-app-prompt">
      {/* A new tab: a download in this one fires `beforeunload`, which leaves the voice channel. */}
      <a
        className="shell-update-btn shell-update-btn--dock"
        href={downloadUrl}
        target="_blank"
        rel="noreferrer"
        title={t('Download Voxpery for {{platform}}', { platform: DESKTOP_PLATFORM_LABELS[platform] })}
        onPointerEnter={loadDownloadUrl}
        onFocus={loadDownloadUrl}
      >
        <span className="shell-update-dock-copy">
          <span className="shell-update-dock-title">{t('Get the desktop app')}</span>
        </span>
        <ArrowDownToLine size={14} aria-hidden />
      </a>
    </div>
  )
}
