import { t } from '../i18n'
import type { DmChannel } from '../api/contracts'
import DmPeerPanel from './DmPeerPanel'
import SocialActivityPanel from './SocialActivityPanel'

export default function SocialInfoPanel({ peerChannel }: {
  /** The open one-to-one DM: its other person takes the place of Friend Activity. */
  peerChannel?: DmChannel
}) {
  return (
    <aside className="home-side home-side--resources" aria-label={t('Voxpery information')}>
      {peerChannel ? <DmPeerPanel channel={peerChannel} /> : <SocialActivityPanel />}
    </aside>
  )
}
