import { Wifi } from 'lucide-react'
import { t } from '../i18n'
import { formatMetric, getVoicePingLevel } from '../webrtc/voiceDiagnostics'
import { useVoiceNetworkStore } from '../webrtc/voiceNetworkStore'

const PING_CLASS = { good: 'is-good', fair: 'is-mid', poor: 'is-bad' } as const

/** The call bar's ping; it alone redraws when the ping changes (voiceNetworkStore.ts). */
export default function VoicePingChip({ active, joinTimeText }: { active: boolean; joinTimeText: string }) {
  const pingMs = useVoiceNetworkStore((s) => s.pingMs)
  const level = getVoicePingLevel(active, pingMs)
  const stateClass = level === 'good' || level === 'fair' || level === 'poor' ? PING_CLASS[level] : 'is-unknown'
  const display = formatMetric(pingMs, 'ms', '...')
  const label = active ? t('Voice ping: {{ping}}.', { ping: display }) + joinTimeText : t('Voice ping: not in voice')
  return (
    <span className={`callbar-ping-chip ${stateClass}`} role="status" aria-label={label} title={label}>
      <span className="callbar-ping-inline-icon" aria-hidden="true">
        <Wifi size={14} />
      </span>
      <span className="callbar-ping-value">{display}</span>
    </span>
  )
}
