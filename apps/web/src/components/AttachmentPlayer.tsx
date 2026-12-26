import { useCallback, useState } from 'react'
import { Film, LoaderCircle, Play } from 'lucide-react'
import { attachmentApi } from '../api'
import { t } from '../i18n'
import { mediaRemoved, mediaStarted, type MediaKind } from '../mediaPlayback'
import { useAuthStore } from '../stores/auth'
import type { Attachment } from '../types'
import AttachmentFileRow from './AttachmentFileRow'

type Playback =
  | { step: 'idle' | 'loading' | 'unreachable' | 'unplayable' }
  | { step: 'open'; url: string }

/**
 * A video or sound of a message. Until play is pressed nothing is downloaded: the box shows only the
 * name and the size. The box keeps its size when the player opens, so the chat does not move.
 */
export default function AttachmentPlayer({ attachment, kind }: { attachment: Attachment; kind: MediaKind }) {
  const token = useAuthStore((s) => s.token)
  const [playback, setPlayback] = useState<Playback>({ step: 'idle' })
  const id = attachment.id ?? ''
  const name = attachment.name || (kind === 'video' ? t('Video') : t('Sound'))

  const open = async () => {
    setPlayback({ step: 'loading' })
    try {
      const { media_url: url } = await attachmentApi.link(id, token)
      setPlayback(url ? { step: 'open', url } : { step: 'unplayable' })
    } catch {
      setPlayback({ step: 'unreachable' })
    }
  }

  const trackElement = useCallback((element: HTMLMediaElement | null) => {
    if (element) return () => mediaRemoved(element)
  }, [])

  const player = playback.step === 'open' && {
    ref: trackElement,
    src: playback.url,
    controls: true,
    autoPlay: true,
    controlsList: 'nodownload',
    'aria-label': name,
    onPlay: (event: { currentTarget: HTMLMediaElement }) => mediaStarted(event.currentTarget, id),
    onError: (event: { currentTarget: HTMLMediaElement }) => {
      const failure = event.currentTarget.error?.code
      setPlayback({ step: failure === MediaError.MEDIA_ERR_NETWORK ? 'unreachable' : 'unplayable' })
    },
  }
  const problem = playback.step === 'unreachable' ? t('Could not load. Press play to try again.')
    : playback.step === 'unplayable' ? t('This file cannot be played here. You can download it.')
      : undefined

  return (
    <div className={`attachment-player is-${kind}`} role="group" aria-label={name}>
      <div className="attachment-player__stage">
        {player ? (
          kind === 'video' ? <video {...player} playsInline /> : <audio {...player} />
        ) : (
          <>
            {kind === 'video' && <Film className="attachment-player__art" size={40} aria-hidden="true" />}
            <button
              type="button"
              className="attachment-player__play"
              aria-label={t('Play {{name}}', { name })}
              disabled={playback.step === 'loading' || playback.step === 'unplayable'}
              onClick={() => void open()}
            >
              {playback.step === 'loading' ? <LoaderCircle className="is-spinning" size={22} aria-hidden="true" /> : <Play size={22} aria-hidden="true" />}
            </button>
            {kind === 'audio' && <span className="attachment-player__line" aria-hidden="true" />}
          </>
        )}
      </div>
      <AttachmentFileRow attachment={attachment} name={name} note={problem} />
    </div>
  )
}
