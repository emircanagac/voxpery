import { t } from '../i18n'
import { WifiOff } from 'lucide-react'
import { useConnectionLost } from '../hooks/useConnectionLost'
import { useSocketStore } from '../stores/socket'

/**
 * Tells the user the realtime connection is down while the app keeps retrying. It never blocks
 * the page: everything already loaded stays usable.
 */
export default function ConnectionBanner() {
  const resumeConnection = useSocketStore((s) => s.resumeConnection)
  if (!useConnectionLost()) return null

  return (
    <div className="connection-banner" role="status" aria-live="polite">
      <WifiOff size={14} aria-hidden />
      <span>{t('Connection lost. Reconnecting…')}</span>
      <button type="button" className="connection-banner-retry" onClick={resumeConnection}>
        {t('Try now')}
      </button>
    </div>
  )
}
