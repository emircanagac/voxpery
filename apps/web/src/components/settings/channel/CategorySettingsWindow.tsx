import { useMemo, type RefObject } from 'react'
import { Folder, Shield } from 'lucide-react'
import { CHANNEL_PERMISSION_OPTIONS } from '../../../channelPermissionOptions'
import { t } from '../../../i18n'
import { useAuthStore } from '../../../stores/auth'
import SettingsDialog from '../SettingsDialog'
import { categorySource } from './categorySource'
import PermissionOverrides from './PermissionOverrides'

/** What each role may do in every channel of a category, unless a channel says otherwise. */
export default function CategorySettingsWindow({ serverId, category, compact, returnFocusRef, onClose }: {
  serverId: string
  category: string
  compact: boolean
  returnFocusRef: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const token = useAuthStore((state) => state.token)
  const source = useMemo(() => categorySource(serverId, category, token), [category, serverId, token])
  return (
    <SettingsDialog
      label={t('Category permissions')}
      sectionsLabel={t('Settings sections')}
      identity={{ name: category, subtitle: t('Category permissions'), picture: <span className="settings-window__server"><Folder size={18} aria-hidden="true" /></span> }}
      sections={[{
        id: 'permissions', label: t('Permissions'), description: t('What each role can do in the channels of this category. A channel can say otherwise.'), icon: <Shield size={18} />,
      }]}
      active="permissions"
      compact={compact}
      returnFocusRef={returnFocusRef}
      onSelect={() => {}}
      onClose={onClose}
    >
      <PermissionOverrides serverId={serverId} source={source} options={CHANNEL_PERMISSION_OPTIONS} compact={compact} />
    </SettingsDialog>
  )
}
