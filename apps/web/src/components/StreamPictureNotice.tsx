import { t } from '../i18n'
import { Eye } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { streamFrameAspect, streamPictureMissing } from './voiceStageLayout'

const CHECK_INTERVAL_MS = 500

/** Checks the stream's current frame size twice a second; `readFrame` gives null while it is unknown. */
function usePictureMissing(readFrame: () => { width: number; height: number } | null): boolean {
  const [missing, setMissing] = useState(false)

  useEffect(() => {
    const startedAt = Date.now()
    let sawPicture = false
    const check = () => {
      const frame = readFrame()
      if (!frame) return
      if (streamFrameAspect(frame.width, frame.height) !== null) sawPicture = true
      setMissing(streamPictureMissing({
        startedAt,
        now: Date.now(),
        frameWidth: frame.width,
        frameHeight: frame.height,
        sawPicture,
      }))
    }
    check()
    const timer = window.setInterval(check, CHECK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [readFrame])

  return missing
}

function ownPictureMissingHint() {
  return t('The shared window is minimized or not visible. Bring it back, or share your entire screen, which works best for games.')
}

/**
 * Says why a screen share tile stays black: Windows gives no picture of a shared window that is
 * minimized or hidden (games are a common case). It reads the `<video>` of its own tile, so it
 * is placed next to that video inside the tile.
 */
export default function StreamPictureNotice({ own }: { own: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const readFrame = useCallback(() => {
    const video = ref.current?.parentElement?.querySelector('video')
    return video ? { width: video.videoWidth, height: video.videoHeight } : null
  }, [])
  const missing = usePictureMissing(readFrame)

  return (
    <div ref={ref} className="voice-stage-picture-notice" role="status" hidden={!missing}>
      {missing && (own ? (
        <>
          <strong>{t('Viewers see no picture')}</strong>
          <span>{ownPictureMissingHint()}</span>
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

/**
 * The sharer's tile while their own preview is off. Nothing is drawn from the capture, so the frame
 * size comes from the capture track itself, which follows the frames the shared window really gives.
 */
export function PausedStreamPreview({ track, byUser, onShow }: {
  track: MediaStreamTrack | null
  /** The sharer turned the preview off; otherwise it is off because every share starts that way. */
  byUser: boolean
  onShow: () => void
}) {
  const readFrame = useCallback(() => {
    const { width, height } = track?.getSettings?.() ?? {}
    return width && height ? { width, height } : null
  }, [track])
  const missing = usePictureMissing(readFrame)

  return (
    <div className="screen-share-preview-paused">
      <div className="voice-stage-hidden-media-title" role="status">
        {missing ? t('Viewers see no picture') : t('Your stream is still running')}
      </div>
      <div className="voice-stage-hidden-media-sub">
        {missing
          ? ownPictureMissingHint()
          : byUser
            ? t('Viewers see it as usual. Only your preview is paused.')
            : t('Your preview is off to save resources. Viewers see your stream as usual.')}
      </div>
      <button type="button" className="voice-stage-hidden-media-show" onClick={onShow}>
        <Eye size={14} />
        {byUser ? t('Resume preview') : t('Show preview')}
      </button>
    </div>
  )
}
