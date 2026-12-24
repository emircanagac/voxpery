import { t } from '../i18n'
import { useLinkPreviewPreference } from '../linkPreviewPreference'
import { useFeatureStore } from '../stores/features'

/** Appearance setting for link cards; left out while the server does not make them. */
export default function LinkPreviewSetting() {
  const available = useFeatureStore((s) => s.features?.link_previews_enabled ?? false)
  const { showLinkPreviews, setShowLinkPreviews } = useLinkPreviewPreference()
  if (!available) return null
  return (
    <div className="appearance-group">
      <div className="appearance-setting-row">
        <div className="theme-settings-copy">
          <strong>{t('Link previews')}</strong>
          <span>{t('Shows the title and picture of linked pages below messages. When off, links you send get no preview for anyone. Saved on this device.')}</span>
        </div>
        <button
          type="button"
          className={`user-toggle ${showLinkPreviews ? 'active' : ''}`}
          aria-label={t('Link previews')}
          aria-pressed={showLinkPreviews}
          onClick={() => setShowLinkPreviews(!showLinkPreviews)}
        >
          {showLinkPreviews ? t('On') : t('Off')}
        </button>
      </div>
    </div>
  )
}
