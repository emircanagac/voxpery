import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Check, Settings2 } from 'lucide-react'
import { t } from '../i18n'
import { readScreenShareQuality, SCREEN_SHARE_QUALITIES, type ScreenShareQuality } from '../webrtc/screenShareQuality'

function qualityLabel(quality: ScreenShareQuality): string {
  switch (quality) {
    case '1080p60': return '1080p 60'
    case '1080p30': return '1080p 30'
    case '720p60': return '720p 60'
    default: return t('Auto')
  }
}

/** The sharer's quality menu on their own stream tile; a choice applies to the running share. */
export default function ScreenShareQualityMenu({ onChange }: { onChange: (quality: ScreenShareQuality) => void | Promise<void> }) {
  const [quality, setQuality] = useState<ScreenShareQuality>(() => readScreenShareQuality())
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const close = () => {
    setOpen(false)
    buttonRef.current?.focus()
  }

  const choose = (next: ScreenShareQuality) => {
    close()
    if (next === quality) return
    setQuality(next)
    void Promise.resolve(onChange(next)).catch(() => undefined)
  }

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])
    const index = items.indexOf(document.activeElement as HTMLElement)
    const step = event.key === 'ArrowDown' ? 1 : -1
    items[(index + step + items.length) % items.length]?.focus()
  }

  return (
    <div className="screen-share-quality" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="screen-share-controls-btn"
        title={t('Stream quality')}
        aria-label={t('Stream quality')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Settings2 size={16} />
      </button>
      {open && (
        <div id={menuId} ref={menuRef} className="screen-share-quality-menu" role="menu" aria-label={t('Stream quality')} onKeyDown={onMenuKeyDown}>
          {SCREEN_SHARE_QUALITIES.map((item) => (
            <button
              key={item}
              type="button"
              role="menuitemradio"
              aria-checked={item === quality}
              tabIndex={item === quality ? 0 : -1}
              onClick={() => choose(item)}
            >
              <span>{qualityLabel(item)}</span>
              {item === quality && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
