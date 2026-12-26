import { t } from '../i18n'
import { useLinkPreviewPreference } from '../linkPreviewPreference'
import { useFeatureStore } from '../stores/features'
import { SettingsRow, SettingsSwitch } from './settings/SettingsParts'

/** Appearance setting for link cards; left out while the server does not make them. */
export default function LinkPreviewSetting() {
  const available = useFeatureStore((s) => s.features?.link_previews_enabled ?? false)
  const { showLinkPreviews, setShowLinkPreviews } = useLinkPreviewPreference()
  if (!available) return null
  return (
    <SettingsRow
      title={t('Link previews')}
      description={t('Shows the title and picture of linked pages below messages. When off, links you send get no preview for anyone. Saved on this device.')}
    >
      <SettingsSwitch checked={showLinkPreviews} label={t('Link previews')} onChange={setShowLinkPreviews} />
    </SettingsRow>
  )
}
