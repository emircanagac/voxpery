import { t } from '../i18n'
import { useRef, useState, type RefObject } from 'react'
import { Smile } from 'lucide-react'
import type { StatusMessage } from '../types'
import { formatTime } from '../dateFormat'
import {
  MAX_STATUS_MESSAGE_CHARS,
  statusMessageDurationSecs,
  statusMessageText,
  type StatusMessageDuration,
} from '../statusMessage'
import ChipGroup from './ChipGroup'
import EmojiPicker from './EmojiPicker'
import FormDialog, { DialogField } from './FormDialog'
import { PersonCard } from './PersonCard'
import { SettingsCards } from './settings/SettingsParts'

const READY_MESSAGES = [
  t('🎮 In a match'), t('☕ Back soon'), t('🎧 Listening only'), t('🍿 Watching a movie'), t('📚 Studying'),
].map((label) => ({ value: label, label }))

type Props = {
  /** The user, as the preview shows them. */
  person: { username: string; avatar_url?: string | null; status?: string | null }
  current: StatusMessage | null | undefined
  /** Resolves to an error text, or `null` once saved. */
  onSave: (text: string, durationSecs: number | undefined) => Promise<string | null>
  /** Takes the current message away; offered while there is one. */
  onRemove?: () => Promise<void>
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}

export default function StatusMessageDialog({ person, current, onSave, onRemove, onClose, returnFocusRef }: Props) {
  // A message that ends while the dialog is open keeps its text here, ready to be saved again.
  const [initial] = useState(() => (statusMessageText(current) ? current : null))
  const [text, setText] = useState(initial?.text ?? '')
  const [duration, setDuration] = useState<StatusMessageDuration>(initial ? (initial.expires_at ? 'keep' : 'none') : 'today')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const emojiButtonRef = useRef<HTMLButtonElement>(null)

  const insertEmoji = (emoji: string) => {
    const input = inputRef.current
    const start = input?.selectionStart ?? text.length
    const end = input?.selectionEnd ?? text.length
    const next = text.slice(0, start) + emoji + text.slice(end)
    setEmojiOpen(false)
    if (next.length <= MAX_STATUS_MESSAGE_CHARS) setText(next)
    requestAnimationFrame(() => {
      input?.focus()
      if (next.length <= MAX_STATUS_MESSAGE_CHARS) input?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  const submit = async () => {
    setSaving(true)
    setError(null)
    const failure = await onSave(text.trim(), statusMessageDurationSecs(duration, initial))
    if (failure === null) onClose()
    else {
      setError(failure)
      setSaving(false)
    }
  }

  const durations: { value: StatusMessageDuration; label: string }[] = [
    ...(initial?.expires_at ? [{ value: 'keep' as const, label: t('Until {{time}}', { time: formatTime(initial.expires_at) }) }] : []),
    { value: '30m', label: t('30 minutes') },
    { value: '4h', label: t('4 hours') },
    { value: 'today', label: t('Today') },
    { value: 'none', label: t('Don\'t clear') },
  ]
  const status = person.status === 'dnd' ? t('Do Not Disturb') : person.status === 'online' ? t('Online') : t('Offline')

  return (
    <FormDialog
      title={t('Status message')}
      subtitle={t('Shown under your name.')}
      submitLabel={saving ? t('Saving...') : t('Save')}
      disabled={!text.trim()}
      busy={saving}
      error={error && t(error)}
      returnFocusRef={returnFocusRef}
      footer={initial && onRemove && (
        <button type="button" className="btn btn-secondary form-dialog__footer-start" onClick={() => { void onRemove(); onClose() }} disabled={saving}>{t('Remove status message')}</button>
      )}
      onSubmit={() => void submit()}
      onClose={onClose}
      onEscape={emojiOpen ? () => {
        setEmojiOpen(false)
        emojiButtonRef.current?.focus()
      } : undefined}
    >
      <PersonCard username={person.username} avatarUrl={person.avatar_url} status={person.status} detail={text.trim() || status} end={<small>{t('Preview')}</small>} />
      <div className="form-dialog__field status-message-fields">
        <div className="status-message-row">
          <input
            ref={inputRef}
            type="text"
            aria-label={t('What are you up to?')}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={MAX_STATUS_MESSAGE_CHARS}
            placeholder={t('In a match, back at 21:00')}
            autoComplete="off"
            disabled={saving}
            data-first-focus
          />
          <button
            ref={emojiButtonRef}
            type="button"
            className="btn btn-secondary status-message-emoji"
            aria-label={t('Choose an emoji')}
            title={t('Choose an emoji')}
            aria-expanded={emojiOpen}
            onClick={() => setEmojiOpen((open) => !open)}
          >
            <Smile size={18} aria-hidden="true" />
          </button>
        </div>
        {emojiOpen && (
          <div className="status-message-emoji-panel">
            <EmojiPicker reactionMode compact autoFocus searchLabel={t('Search emoji')} onSelect={insertEmoji} />
          </div>
        )}
        <ChipGroup label={t('Ready status messages')} value={text.trim()} options={READY_MESSAGES} disabled={saving} onChange={setText} />
      </div>
      <DialogField label={t('Clear after')}>
        <SettingsCards layout="row" label={t('Clear after')} value={duration} options={durations} onChange={setDuration} disabled={saving} />
      </DialogField>
    </FormDialog>
  )
}
