import { useEffect } from 'react'
import { useWebrtcDiagnostics } from './hooks/useWebrtcDiagnostics'
import { useVoiceNetworkStore } from './voiceNetworkStore'

export type VoiceNetworkProbeProps = Parameters<typeof useWebrtcDiagnostics>[0]

/**
 * Samples the call's ping and connection statistics in a component of its own, so their
 * updates (every 0.7-2.5 s) redraw nothing but this empty component and the ping chip.
 */
export default function VoiceNetworkProbe(props: VoiceNetworkProbeProps) {
  const { pingMs } = useWebrtcDiagnostics(props)
  const setPingMs = useVoiceNetworkStore((s) => s.setPingMs)
  useEffect(() => { setPingMs(pingMs) }, [pingMs, setPingMs])
  useEffect(() => () => setPingMs(null), [setPingMs])
  return null
}
