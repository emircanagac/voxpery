import { t } from '../i18n'
import type { DmChannel } from '../api/contracts'
import { useDmPanelStore } from '../stores/dmPanel'
import DmPeerPanel from './DmPeerPanel'
import GroupPanel from './GroupPanel'
import SocialActivityPanel from './SocialActivityPanel'

export default function SocialInfoPanel({ channel, onGroupDialog }: {
  /** The open DM or group: its people take the place of Friend Activity. */
  channel?: DmChannel
  onGroupDialog?: (kind: 'settings' | 'add') => void
}) {
  const open = useDmPanelStore((state) => state.open)
  if (channel && !open) return null
  return (
    <aside className="home-side home-side--resources" aria-label={t('Voxpery information')}>
      {!channel ? <SocialActivityPanel />
        : channel.is_group ? <GroupPanel channel={channel} onDialog={(kind) => onGroupDialog?.(kind)} />
          : <DmPeerPanel channel={channel} />}
    </aside>
  )
}
