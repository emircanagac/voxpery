import { useId, useState } from 'react'
import { MonitorUp, Settings2 } from 'lucide-react'
import { t } from '../i18n'
import { buttonAnchor } from '../menuAnchor'
import {
  readScreenShareQuality,
  SCREEN_SHARE_QUALITIES,
  screenShareQualityDetail,
  screenShareQualityLabel,
  type ScreenShareQuality,
} from '../webrtc/screenShareQuality'
import Menu, { MenuItem, type MenuAnchor } from './Menu'

/** The sharer's quality menu on their own stream tile; a choice applies to the running share. */
export default function ScreenShareQualityMenu({ onChange }: { onChange: (quality: ScreenShareQuality) => void | Promise<void> }) {
  const [quality, setQuality] = useState<ScreenShareQuality>(() => readScreenShareQuality())
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  const menuId = useId()

  const choose = (next: ScreenShareQuality) => {
    if (next === quality) return
    setQuality(next)
    void Promise.resolve(onChange(next)).catch(() => undefined)
  }

  return (
    <div className="screen-share-quality">
      <button
        type="button"
        className="screen-share-controls-btn"
        title={t('Stream quality')}
        aria-label={t('Stream quality')}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        aria-controls={anchor ? menuId : undefined}
        onClick={(event) => setAnchor(anchor ? null : buttonAnchor(event, { side: 'above', align: 'end' }))}
      >
        <Settings2 size={16} />
      </button>
      {anchor && (
        <Menu anchor={anchor} id={menuId} label={t('Stream quality')} onClose={() => setAnchor(null)}>
          {SCREEN_SHARE_QUALITIES.map((item) => (
            <MenuItem key={item} icon={<MonitorUp size={16} />} detail={screenShareQualityDetail(item)} selected={item === quality} onSelect={() => choose(item)}>
              {screenShareQualityLabel(item)}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  )
}
