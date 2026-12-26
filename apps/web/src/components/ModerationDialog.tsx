import { useState } from 'react'
import { Ban, Clock, Info, UserX } from 'lucide-react'
import { t } from '../i18n'
import { useAppStore } from '../stores/app'
import AutoGrowTextarea from './AutoGrowTextarea'
import ChipGroup from './ChipGroup'
import FormDialog, { DialogField, DialogNote } from './FormDialog'
import { MemberCard } from './PersonCard'
import { SettingsCards } from './settings/SettingsParts'

export type ModerationKind = 'timeout' | 'kick' | 'ban'

type Minutes = '5' | '60' | '1440' | '10080'

const DURATIONS: { value: Minutes; label: string; submit: string }[] = [
  { value: '5', label: t('5 minutes'), submit: t('Time out for 5 minutes') },
  { value: '60', label: t('1 hour'), submit: t('Time out for 1 hour') },
  { value: '1440', label: t('24 hours'), submit: t('Time out for 24 hours') },
  { value: '10080', label: t('7 days'), submit: t('Time out for 7 days') },
]
/** The reason is stored as text, so the ready ones are written in the moderator's language. */
const REASONS = [t('Spam'), t('Insults'), t('Off topic')].map((label) => ({ value: label, label }))

function result(kind: ModerationKind, name: string, inVoice: boolean) {
  if (kind === 'kick') return t('{{name}} leaves the server, but can join again with an invite.', { name })
  if (kind === 'ban') return t('{{name}} leaves the server and cannot join again until the ban is lifted.', { name })
  return inVoice
    ? t('{{name}} is removed from the voice channel. They can still read, but cannot write or talk until the time is up.', { name })
    : t('{{name}} can still read, but cannot write or talk until the time is up.', { name })
}

/** Time out, kick or ban a member: who it is, why, and what happens. */
export default function ModerationDialog({ kind, serverId, member, onConfirm, onClose }: {
  kind: ModerationKind
  serverId: string
  member: { userId: string; username: string; avatarUrl?: string | null }
  /** Resolves to an error text, or `null` when it is done; the window closes then. */
  onConfirm: (reason: string, minutes: number) => Promise<string | null>
  onClose: () => void
}) {
  const { userId, username } = member
  const inVoice = useAppStore((state) => {
    const channelId = state.voiceStates[userId]
    return !!channelId && state.voiceStateServerIds[userId] === serverId
  })
  const [minutes, setMinutes] = useState<Minutes>('60')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const confirm = async () => {
    setBusy(true)
    setError(null)
    const failure = await onConfirm(reason.trim(), Number(minutes))
    if (failure === null) onClose()
    else {
      setError(failure)
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title={kind === 'timeout' ? t('Time out {{name}}?', { name: username })
        : kind === 'kick' ? t('Kick {{name}}?', { name: username }) : t('Ban {{name}}?', { name: username })}
      tone="danger"
      submitIcon={kind === 'timeout' ? <Clock size={16} aria-hidden="true" /> : kind === 'kick' ? <UserX size={16} aria-hidden="true" /> : <Ban size={16} aria-hidden="true" />}
      submitLabel={kind === 'timeout' ? DURATIONS.find((entry) => entry.value === minutes)!.submit
        : kind === 'kick' ? t('Kick from server') : t('Ban from server')}
      busy={busy}
      error={error}
      onSubmit={() => void confirm()}
      onClose={onClose}
    >
      <MemberCard serverId={serverId} userId={userId} username={username} avatarUrl={member.avatarUrl} />
      {kind === 'timeout' && (
        <DialogField label={t('For how long?')}>
          <SettingsCards layout="row" label={t('For how long?')} value={minutes} options={DURATIONS} onChange={setMinutes} disabled={busy} />
        </DialogField>
      )}
      <DialogField label={t('Reason')} htmlFor="moderation-reason" hint={t('Optional')}>
        <ChipGroup label={t('Ready reasons')} value={reason} options={REASONS} disabled={busy} onChange={(next) => setReason(next === reason ? '' : next)} />
        <AutoGrowTextarea
          id="moderation-reason"
          value={reason}
          maxLength={500}
          rows={1}
          disabled={busy}
          placeholder={t('Moderators see it in the audit log')}
          onChange={(event) => setReason(event.target.value)}
        />
      </DialogField>
      <DialogNote icon={<Info size={16} aria-hidden="true" />}>{result(kind, username, inVoice)}</DialogNote>
    </FormDialog>
  )
}
