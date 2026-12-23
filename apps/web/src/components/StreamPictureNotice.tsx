import { t } from '../i18n'
import { Eye } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createStreamFreezeDetector } from './streamFreeze'
import { streamFrameAspect, streamPictureMissing } from './voiceStageLayout'

const CHECK_INTERVAL_MS = 500

interface StreamFrame {
  width: number
  height: number
  /** Frames so far, or null where the browser does not say. */
  frames: number | null
}

type PictureProblem = 'missing' | 'frozen' | null

/**
 * Checks the stream's frames twice a second; `readFrame` gives null while they are unknown. Only a
 * shared window can be minimized: an entire screen that stands still is not reported as frozen.
 */
function usePictureProblem(readFrame: () => StreamFrame | null, isWindow: boolean): PictureProblem {
  const [problem, setProblem] = useState<PictureProblem>(null)

  useEffect(() => {
    const startedAt = Date.now()
    let sawPicture = false
    const isFrozen = createStreamFreezeDetector()
    const check = () => {
      const frame = readFrame()
      if (!frame) return
      if (streamFrameAspect(frame.width, frame.height) !== null) sawPicture = true
      const now = Date.now()
      const missing = streamPictureMissing({
        startedAt,
        now,
        frameWidth: frame.width,
        frameHeight: frame.height,
        sawPicture,
      })
      const frozen = isWindow && isFrozen(now, frame.frames)
      setProblem(missing ? 'missing' : frozen ? 'frozen' : null)
    }
    check()
    const timer = window.setInterval(check, CHECK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [isWindow, readFrame])

  return problem
}

function ownPictureMissingHint() {
  return t('The shared window is minimized or not visible. Bring it back, or share your entire screen, which works best for games.')
}

function ownPictureFrozenHint() {
  return t('If you minimized the shared window, bring it back.')
}

/**
 * Says why a screen share tile stays black or stands still: Windows gives no new picture of a shared
 * window that is minimized or hidden (games are a common case). It reads the `<video>` of its own
 * tile, so it is placed next to that video inside the tile.
 */
export default function StreamPictureNotice({ own, isWindow }: { own: boolean; isWindow: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const readFrame = useCallback(() => {
    const video = ref.current?.parentElement?.querySelector('video')
    return video ? {
      width: video.videoWidth,
      height: video.videoHeight,
      frames: video.getVideoPlaybackQuality?.().totalVideoFrames ?? null,
    } : null
  }, [])
  const problem = usePictureProblem(readFrame, isWindow)

  return (
    <div
      ref={ref}
      className={`voice-stage-picture-notice${problem === 'frozen' ? ' voice-stage-picture-notice--frozen' : ''}`}
      role="status"
      hidden={!problem}
    >
      {problem === 'frozen' && (
        <>
          <strong>{own ? t('Viewers see a still picture') : t('The picture is standing still')}</strong>
          <span>{own ? ownPictureFrozenHint() : t('The shared window may be minimized.')}</span>
        </>
      )}
      {problem === 'missing' && (own ? (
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
    // Not in TypeScript's DOM types yet; browsers without it only miss the still picture notice.
    const stats = (track as (MediaStreamTrack & { stats?: { deliveredFrames?: number } }) | null)?.stats
    return width && height ? { width, height, frames: stats?.deliveredFrames ?? null } : null
  }, [track])
  const problem = usePictureProblem(readFrame, track?.getSettings?.().displaySurface === 'window')

  return (
    <div className="screen-share-preview-paused">
      <div className="voice-stage-hidden-media-title" role="status">
        {problem === 'missing'
          ? t('Viewers see no picture')
          : problem === 'frozen' ? t('Viewers see a still picture') : t('Your stream is still running')}
      </div>
      <div className="voice-stage-hidden-media-sub">
        {problem
          ? problem === 'missing' ? ownPictureMissingHint() : ownPictureFrozenHint()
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
