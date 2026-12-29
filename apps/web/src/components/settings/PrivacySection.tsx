import { CircleSlash, Download, Trash2 } from 'lucide-react'
import { formatDate } from '../../dateFormat'
import { t } from '../../i18n'
import { useBlocksStore } from '../../stores/blocks'
import { unblockWithNotice } from '../../unblock'
import PersonAvatar from '../PersonAvatar'
import type { UserSettingsWindowProps } from '../UserSettingsWindow'
import { SettingsBox, SettingsButton, SettingsRow } from './SettingsParts'

export default function PrivacySection({
  exportingData, setExportPassword, setExportError, setShowExportModal,
  setDeletePassword, setDeleteConfirm, setDeleteError, setShowDeleteModal,
}: UserSettingsWindowProps) {
  const blockedPeople = useBlocksStore((state) => state.people)
  return <>
    <SettingsBox title={t('Blocked people')}>
      {blockedPeople.length === 0 && (
        <SettingsRow
          icon={<CircleSlash size={18} />}
          title={t('You have not blocked anyone')}
          description={t('Block someone from their menu or profile. They are not told.')}
        />
      )}
      {blockedPeople.map((person) => (
        <SettingsRow
          key={person.id}
          icon={<PersonAvatar username={person.username} avatarUrl={person.avatar_url} />}
          title={person.username}
          description={t('Blocked on {{date}}', { date: formatDate(person.blocked_at) })}
        >
          <SettingsButton aria-label={t('Unblock {{username}}', { username: person.username })} onClick={() => { void unblockWithNotice(person) }}>{t('Unblock')}</SettingsButton>
        </SettingsRow>
      ))}
    </SettingsBox>
    <SettingsBox title={t('Your data')}>
      <SettingsRow
        icon={<Download size={18} />}
        title={t('Data export')}
        description={t('Download your account details, the messages you wrote, your picture and the files you uploaded as a ZIP file. It does not replace the answer to a formal request for your personal data.')}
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
