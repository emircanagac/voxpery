import { t } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { streamFrameAspect, streamPictureMissing } from './voiceStageLayout'

const CHECK_INTERVAL_MS = 500

/**
 * Says why a screen share tile stays black: Windows gives no picture of a shared window that is
 * minimized or hidden (games are a common case). It reads the `<video>` of its own tile, so it
 * is placed next to that video inside the tile.
 */
export default function StreamPictureNotice({ own }: { own: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    const startedAt = Date.now()
    let sawPicture = false
    const check = () => {
      const video = ref.current?.parentElement?.querySelector('video')
      if (!video) return
      if (streamFrameAspect(video.videoWidth, video.videoHeight) !== null) sawPicture = true
      setMissing(streamPictureMissing({
        startedAt,
        now: Date.now(),
        frameWidth: video.videoWidth,
        frameHeight: video.videoHeight,
        sawPicture,
      }))
    }
    check()
    const timer = window.setInterval(check, CHECK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div ref={ref} className="voice-stage-picture-notice" role="status" hidden={!missing}>
      {missing && (own ? (
        <>
          <strong>{t('Viewers see no picture')}</strong>
          <span>{t('The shared window is minimized or not visible. Bring it back, or share your entire screen, which works best for games.')}</span>
        </>
      ) : (
        <>
          <strong>{t('No picture')}</strong>
          <span>{t('The shared window is minimized or not visible.')}</span>
        </>
      ))}
    </div>
  )
}
