import { t } from '../i18n'
import { useRef, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Smile } from 'lucide-react'
import type { StatusMessage } from '../types'
import { formatTime } from '../dateFormat'
import {
  MAX_STATUS_MESSAGE_CHARS,
  statusMessageDurationSecs,
  statusMessageText,
  type StatusMessageDuration,
} from '../statusMessage'
import EmojiPicker from './EmojiPicker'
import ModalSurface from './ModalSurface'

type Props = {
  current: StatusMessage | null | undefined
  /** Resolves to an error text, or `null` once saved. */
  onSave: (text: string, durationSecs: number | undefined) => Promise<string | null>
  /** Takes the current message away; offered while there is one. */
  onRemove?: () => Promise<void>
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}

export default function StatusMessageDialog({ current, onSave, onRemove, onClose, returnFocusRef }: Props) {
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

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !text.trim()) return
    setSaving(true)
    setError(null)
    const failure = await onSave(text.trim(), statusMessageDurationSecs(duration, initial))
    if (failure === null) onClose()
    else {
      setError(failure)
      setSaving(false)
    }
  }

  return createPortal(
    <div className="modal-overlay" onClick={() => !saving && onClose()}>
      <ModalSurface
        as="form"
        name={t('Status message')}
        className="modal status-message-modal"
        returnFocusRef={returnFocusRef}
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
        onEscape={() => {
          if (emojiOpen) {
            setEmojiOpen(false)
            emojiButtonRef.current?.focus()
          } else if (!saving) onClose()
        }}
      >
        <h2>{t('Status message')}</h2>
        <div className="form-group">
          <label htmlFor="status-message-text">{t('What are you up to?')}</label>
          <div className="status-message-row">
            <input
              ref={inputRef}
              id="status-message-text"
              type="text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={MAX_STATUS_MESSAGE_CHARS}
              placeholder={t('In a match, back at 21:00')}
              autoComplete="off"
              autoFocus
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
        </div>
        {emojiOpen && (
          <div className="status-message-emoji-panel">
            <EmojiPicker reactionMode compact autoFocus searchLabel={t('Search emoji')} onSelect={insertEmoji} />
          </div>
        )}
        <div className="form-group">
          <label htmlFor="status-message-duration">{t('Clear after')}</label>
          <select id="status-message-duration" value={duration} onChange={(event) => setDuration(event.target.value as StatusMessageDuration)}>
            {initial?.expires_at && <option value="keep">{t('Until {{time}}', { time: formatTime(initial.expires_at) })}</option>}
            <option value="30m">{t('30 minutes')}</option>
            <option value="4h">{t('4 hours')}</option>
            <option value="today">{t('Today')}</option>
            <option value="none">{t('Don\'t clear')}</option>
          </select>
        </div>
        {error && <div className="pw-error" role="alert">{error}</div>}
        <div className="modal-actions">
          {initial && onRemove && (
            <button type="button" className="btn btn-secondary status-message-remove" onClick={() => { void onRemove(); onClose() }} disabled={saving}>{t('Remove status message')}</button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>{t('Cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving || !text.trim()}>{saving ? t('Saving...') : t('Save')}</button>
        </div>
      </ModalSurface>
    </div>,
    document.body,
  )
}
