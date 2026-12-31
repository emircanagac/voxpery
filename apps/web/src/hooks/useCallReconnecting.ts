import { useEffect, useState } from 'react'
import { useAppStore } from '../stores/app'

/** Resuming the connection to the voice server usually takes a moment that nobody notices. */
export const SIGNAL_GRACE_MS = 2000

/**
 * What the call has lost, from when it is worth saying until it is connected again. `media` is the
 * certain case: LiveKit is rebuilding the whole connection, so nobody hears the user and no
 * speaking light is shown. Between two attempts LiveKit reports other states; the loss stays.
 */
export function useCallReconnecting(roomState: string): 'media' | 'signal' | null {
  const [lost, setLost] = useState<'media' | 'signal' | null>(null)
  const over = roomState === 'connected' || roomState === 'disconnected'
  if (over && lost) setLost(null)
  else if (roomState === 'reconnecting' && lost !== 'media') setLost('media')

  const waiting = roomState === 'signalReconnecting' && !lost
  useEffect(() => {
    if (!waiting) return
    const timer = window.setTimeout(() => setLost('signal'), SIGNAL_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [waiting])

  const mediaLost = lost === 'media'
  useEffect(() => {
    if (!mediaLost) return
    useAppStore.setState({ voiceMediaLost: true })
    return () => { useAppStore.setState({ voiceMediaLost: false }) }
  }, [mediaLost])

  return lost
}
