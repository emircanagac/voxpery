import { t } from '../i18n'
import { topbarEventDates, useTopbarEvent } from '../topbarEvents'
import { SettingsBox, SettingsRow, SettingsSwitch } from './settings/SettingsParts'

/** Appearance setting for the decorations of the current event; there only on its days. */
export default function TopbarEventSetting() {
  const { event, shown, setShown } = useTopbarEvent()
  if (!event) return null
  return (
    <SettingsBox title={event.title} action={<span className="settings-box__note">{topbarEventDates(event)}</span>}>
      <SettingsRow title={t('Decorations')} description={event.description}>
        <SettingsSwitch checked={shown} label={t('Decorations')} onChange={setShown} />
      </SettingsRow>
    </SettingsBox>
  )
}
