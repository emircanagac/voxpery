import { useEffect, useId, useRef, useState } from 'react'
import { ChevronRight, RefreshCw, Wifi } from 'lucide-react'
import { t } from '../i18n'
import type { Server } from '../types'
import { getVoicePingLevel } from '../webrtc/voiceDiagnostics'
import { useVoiceNetworkStore } from '../webrtc/voiceNetworkStore'
import ServerPicture from './ServerPicture'

const HOLD_MS = 350
const AFTER_HOLD_MS = 2000

/**
 * The line under the channel name; it alone redraws when the ping changes (voiceNetworkStore.ts).
 * The server name and the ping lie on top of each other, so the box keeps its size.
 */
function PlaceLine({ active, reconnecting, serverName, revealed, joinTimeText, descriptionId }: {
  active: boolean
  reconnecting: boolean
  serverName: string
  revealed: boolean
  joinTimeText: string
  descriptionId: string
}) {
  const pingMs = useVoiceNetworkStore((state) => state.pingMs)
  const level = getVoicePingLevel(active, pingMs)
  const ping = pingMs === null ? '…' : `${Math.round(pingMs)} ms`
  if (reconnecting) {
    return (
      <span className="voice-place-line is-reconnecting" id={descriptionId}>
        <RefreshCw size={14} aria-hidden="true" />
        {t('Reconnecting…')}
      </span>
    )
  }
  const showPing = revealed || level === 'fair' || level === 'poor'
  return (
    <span className={`voice-place-line is-${level}`}>
      <Wifi size={14} aria-hidden="true" />
      <span className="voice-place-swap">
        <span className={showPing ? 'is-hidden' : undefined}>{serverName}</span>
        <span className={`voice-place-ping${showPing ? '' : ' is-hidden'}`}>{ping}</span>
      </span>
      <span className="sr-only" id={descriptionId}>{t('Voice ping: {{ping}}.', { ping }) + joinTimeText}</span>
    </span>
  )
}

/** Where the user is talking: leads back to the channel, and shows the ping on hover, focus or a long press. */
export default function VoicePlaceButton({ server, channelName, active, reconnecting, joinTimeText, onOpen }: {
  server: Pick<Server, 'id' | 'name' | 'icon_url'> | null
  channelName: string
  active: boolean
  /** The call lost its connection and is getting it back. */
  reconnecting: boolean
  joinTimeText: string
  onOpen: () => void
}) {
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  const [held, setHeld] = useState(false)
  const holdTimerRef = useRef<number | undefined>(undefined)
  const heldRef = useRef(false)
  const descriptionId = useId()
  useEffect(() => () => window.clearTimeout(holdTimerRef.current), [])

  const release = () => {
    window.clearTimeout(holdTimerRef.current)
    if (heldRef.current) holdTimerRef.current = window.setTimeout(() => setHeld(false), AFTER_HOLD_MS)
  }

  const label = t('Return to {{full}}', { full: server ? `${server.name} / ${channelName}` : channelName })
  return (
    <button
      type="button"
      className="active-call-title-btn"
      onClick={() => {
        // The release of a long press asked for the ping, not for the channel.
        if (heldRef.current) heldRef.current = false
        else onOpen()
      }}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') setPointed(true) }}
      onPointerLeave={() => { setPointed(false); release() }}
      onPointerDown={(event) => {
        heldRef.current = false
        if (event.pointerType !== 'touch') return
        window.clearTimeout(holdTimerRef.current)
        holdTimerRef.current = window.setTimeout(() => { heldRef.current = true; setHeld(true) }, HOLD_MS)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onContextMenu={(event) => { if (heldRef.current) event.preventDefault() }}
      onFocus={(event) => setFocused(event.currentTarget.matches(':focus-visible'))}
      onBlur={() => setFocused(false)}
      title={label}
      aria-label={label}
      aria-describedby={descriptionId}
    >
      {server && <ServerPicture server={server} className="voice-room-picture" />}
      <span className="voice-place-copy">
        <span className="voice-place-name"><strong>{channelName}</strong><ChevronRight size={15} aria-hidden="true" /></span>
        <PlaceLine active={active} reconnecting={reconnecting} serverName={server?.name ?? ''} revealed={pointed || focused || held}
          joinTimeText={joinTimeText} descriptionId={descriptionId} />
      </span>
    </button>
  )
}
