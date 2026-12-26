import { useState } from 'react'
import { Flag, Info } from 'lucide-react'
import { serverApi } from '../api'
import AutoGrowTextarea from '../components/AutoGrowTextarea'
import ChipGroup from '../components/ChipGroup'
import FormDialog, { DialogField, DialogNote } from '../components/FormDialog'
import { MemberCard } from '../components/PersonCard'
import { t } from '../i18n'
import { messagePreviewText } from '../replyPreview'
import { useAuthStore } from '../stores/auth'
import { useToastStore } from '../stores/toast'
import { REPORT_REASONS } from './appLayoutModel'

export type ReportTarget = { userId: string; username: string; message?: { id: string; content: string } }
type Reason = (typeof REPORT_REASONS)[number]['value']

/** Tells the server's moderators about a member or one of their messages. */
export default function ReportDialog({ serverId, target, onClose }: { serverId: string; target: ReportTarget; onClose: () => void }) {
  const [reason, setReason] = useState<Reason>('spam')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { message, username } = target

  const submit = async () => {
    const { token } = useAuthStore.getState()
    const note = details.trim() || null
    setBusy(true)
    setError(null)
    try {
      if (message) await serverApi.reportMessage(serverId, message.id, reason, note, token)
      else await serverApi.reportUser(serverId, target.userId, reason, note, token)
      useToastStore.getState().pushToast({
        level: 'info',
        title: t('Report submitted'),
        message: message ? t('The message was reported to the server moderators.') : t('The user was reported to the server moderators.'),
      })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Could not submit report.'))
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title={message ? t('Report this message?') : t('Report {{name}}?', { name: username })}
      submitIcon={<Flag size={16} aria-hidden="true" />}
      submitLabel={t('Send report')}
      busy={busy}
      error={error && t(error)}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <MemberCard serverId={serverId} userId={target.userId} username={username} />
      {message?.content && <blockquote className="form-dialog__quote">{messagePreviewText(message.content, 220)}</blockquote>}
      <DialogField label={t('What is wrong?')}>
        <ChipGroup label={t('What is wrong?')} value={reason} options={REPORT_REASONS} onChange={setReason} disabled={busy} />
      </DialogField>
      <DialogField label={t('Extra details')} htmlFor="report-details" hint={t('Optional')}>
        <AutoGrowTextarea
          id="report-details"
          value={details}
          rows={2}
          maxLength={500}
          disabled={busy}
          placeholder={t('Add a short note to help moderators understand the issue.')}
          onChange={(event) => setDetails(event.target.value)}
        />
      </DialogField>
      <DialogNote icon={<Info size={16} aria-hidden="true" />}>{t('The moderators of this server see your report and your name.')}</DialogNote>
    </FormDialog>
  )
}
