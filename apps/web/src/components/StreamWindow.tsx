import { EyeOff, Pin, PinOff, SquareArrowOutDownLeft } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import styles from '../styles/stream-window.css?inline'
import { attachRemoteVideoElement } from '../webrtc/livekitVideoAttachment'
import { keepStreamWindowVideoFlowing, streamWindowPinned, watchStreamWindowDocument, type StreamWindow as OpenedWindow } from '../webrtc/streamWindow'

function StreamPicture({ track, opened }: { track: MediaStreamTrack; opened: Window }) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  useEffect(() => {
    const element = videoRef.current
    if (!element) return
    const detach = attachRemoteVideoElement(element, track)
    const release = keepStreamWindowVideoFlowing(track, opened)
    return () => {
      release()
      detach()
    }
  }, [opened, track])
  return <video ref={videoRef} autoPlay muted playsInline />
}

interface StreamWindowProps {
  opened: OpenedWindow
  /** Who shares and where, such as "kai · Lounge". */
  title: string
  /** null while the picture is not there (yet). */
  track: MediaStreamTrack | null
  notice: string | null
  onReturn: () => void
  onStop: () => void
}

/** The content of the window that shows one watched stream outside Voxpery. */
export default function StreamWindow({ opened, title, track, notice, onReturn, onStop }: StreamWindowProps) {
  const [target, setTarget] = useState<Document | null>(null)
  const [pinned, setPinned] = useState(streamWindowPinned)

  useEffect(() => watchStreamWindowDocument(opened.window, (document) => {
    if (!document.querySelector('style')) {
      const style = document.createElement('style')
      style.textContent = styles
      document.head.append(style)
    }
    document.documentElement.lang = window.document.documentElement.lang
    setTarget(document)
  }), [opened])
  useEffect(() => {
    if (target) target.title = title
  }, [target, title])

  if (!target) return null
  return createPortal(
    <main aria-label={title}>
      {track && <StreamPicture track={track} opened={opened.window} />}
      {notice && <div className="stream-window-notice" role="status">{notice}</div>}
      <div className="stream-window-bar">
        <span className="stream-window-name">{title}</span>
        {opened.canUnpin && (
          <button
            type="button"
            aria-pressed={pinned}
            aria-label={t('Always on top')}
            title={pinned ? t('Always on top is on') : t('Always on top is off')}
            onClick={() => {
              setPinned(!pinned)
              opened.setPinned(!pinned)
            }}
          >
            {pinned ? <Pin size={16} aria-hidden="true" /> : <PinOff size={16} aria-hidden="true" />}
          </button>
        )}
        <button type="button" aria-label={t('Return to Voxpery')} title={t('Return to Voxpery')} onClick={onReturn}><SquareArrowOutDownLeft size={16} aria-hidden="true" /></button>
        <button type="button" aria-label={t('Stop watching')} title={t('Stop watching')} onClick={onStop}><EyeOff size={16} aria-hidden="true" /></button>
      </div>
    </main>,
    target.body,
  )
}
