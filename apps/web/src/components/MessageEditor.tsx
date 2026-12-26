import { useRef } from 'react'
import { Save, X } from 'lucide-react'
import { useEmojiSuggest } from '../hooks/useEmojiSuggest'
import { t } from '../i18n'
import { countMessageCharacters, hasVisibleText, MESSAGE_COUNTER_THRESHOLD, MESSAGE_MAX_CHARACTERS, truncateMessage } from '../messageLength'
import AutoGrowTextarea from './AutoGrowTextarea'
import EmojiSuggestMenu from './EmojiSuggestMenu'

type Props = {
  value: string
  onChange: (value: string) => void
  onSave: () => void
  onCancel: () => void
}

/** Edits a sent message in its place in the list. */
export default function MessageEditor({ value, onChange, onSave, onCancel }: Props) {
  const fieldRef = useRef<HTMLTextAreaElement>(null)
  const change = (text: string) => onChange(truncateMessage(text, MESSAGE_MAX_CHARACTERS))
  const emojiSuggest = useEmojiSuggest(value, fieldRef, change)
  const left = MESSAGE_MAX_CHARACTERS - countMessageCharacters(value)
  return (
    <div className="dm-edit-row">
      <AutoGrowTextarea
        ref={fieldRef}
        className="home-search"
        aria-label={t('Edit message')}
        aria-autocomplete="list"
        aria-controls={emojiSuggest.controls}
        aria-activedescendant={emojiSuggest.activeDescendant}
        autoFocus
        value={value}
        onChange={(event) => {
          change(event.target.value)
          emojiSuggest.track(event.target.value, event.target.selectionStart)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || emojiSuggest.handleKeyDown(event)) return
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            if (hasVisibleText(value)) onSave()
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }}
        onBlur={emojiSuggest.close}
      />
      {emojiSuggest.open && <EmojiSuggestMenu suggest={emojiSuggest} floating />}
      {left <= MESSAGE_COUNTER_THRESHOLD && (
        <span className={`message-character-count${left <= 0 ? ' is-at-limit' : ''}`} aria-label={t('Characters remaining')}>{left}</span>
      )}
      <div className="message-edit-actions">
        <button type="button" className="message-menu-btn dm-msg-btn" onClick={onSave} title={t('Save')} disabled={!hasVisibleText(value)}>
          <Save size={14} />{' '}{t('Save')}
        </button>
        <button type="button" className="message-menu-btn dm-msg-btn" onClick={onCancel} title={t('Cancel')}>
          <X size={14} />{' '}{t('Cancel')}
        </button>
      </div>
    </div>
  )
}
