import { t } from '../i18n'

/** Shown in place of a page whose code belongs to a newer build, while a call keeps the tab open. */
export default function StaleBuildPage() {
  return (
    <div className="connection-gate">
      <div className="connection-gate-card">
        <h2 className="connection-gate-title">{t('A new version of Voxpery is ready')}</h2>
        <p className="connection-gate-desc">{t('Reload to open this page. Reloading ends your voice call.')}</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          {t('Reload')}
        </button>
      </div>
    </div>
  )
}
