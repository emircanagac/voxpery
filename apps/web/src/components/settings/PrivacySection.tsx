import { Download, Trash2 } from 'lucide-react'
import { t } from '../../i18n'
import type { UserSettingsWindowProps } from '../UserSettingsWindow'
import { SettingsBox, SettingsButton, SettingsRow } from './SettingsParts'

export default function PrivacySection({
  exportingData, setExportPassword, setExportError, setShowExportModal,
  setDeletePassword, setDeleteConfirm, setDeleteError, setShowDeleteModal,
}: UserSettingsWindowProps) {
  return <>
    <SettingsBox title={t('Your data')}>
      <SettingsRow
        icon={<Download size={18} />}
        title={t('Data export')}
        description={t('Download a re-authenticated ZIP with your account, authored messages, avatar, and uploaded files. This bounded convenience archive is not a complete legal access response.')}
      >
        <SettingsButton
          disabled={exportingData}
          onClick={() => {
            setExportPassword('')
            setExportError(null)
            setShowExportModal(true)
          }}
        >
          {exportingData ? t('Exporting…') : t('Export')}
        </SettingsButton>
      </SettingsRow>
    </SettingsBox>
    <SettingsBox title={t('Delete account')} className="is-danger">
      <SettingsRow
        icon={<Trash2 size={18} />}
        title={t('Delete account')}
        description={t('Permanently delete your account and related data.')}
        danger
      >
        <SettingsButton
          tone="danger"
          onClick={() => {
            setDeletePassword('')
            setDeleteConfirm('')
            setDeleteError(null)
            setShowDeleteModal(true)
          }}
        >
          {t('Delete…')}
        </SettingsButton>
      </SettingsRow>
    </SettingsBox>
  </>
}
