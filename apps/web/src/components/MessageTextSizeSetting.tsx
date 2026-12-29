import { t } from '../i18n'
import { useState } from 'react'
import { formatTime } from '../dateFormat'
import { getMessageTextSize, MESSAGE_TEXT_SIZE_OPTIONS, setMessageTextSize, type MessageTextSize } from '../messageTextSize'
import { SettingsRow, SettingsSegmented } from './settings/SettingsParts'

/** Appearance setting for the size of message text, with a sample message drawn at that size. */
export default function MessageTextSizeSetting() {
  const [size, setSize] = useState<MessageTextSize>(() => getMessageTextSize())
  const choose = (next: MessageTextSize) => {
    setSize(next)
    setMessageTextSize(next)
  }
  return (
    <SettingsRow
      title={t('Text size')}
      description={t('Only messages change. Lists keep their size.')}
      wrapControl
      below={(
        <div className="message-text-size-preview" role="group" aria-label={t('Message text preview')}>
          <div className="message-header">
            <span className="message-author">{t('Kai')}</span>
            <span className="message-timestamp">{t('Today at {{time}}', { time: formatTime(new Date(2026, 0, 1, 21, 4)) })}</span>
          </div>
          <div className="message-text">{t("Is everyone in for the match tonight? I'll open the voice channel at nine.")}</div>
        </div>
      )}
    >
      <SettingsSegmented
        label={t('Message text size')}
        value={size}
        options={MESSAGE_TEXT_SIZE_OPTIONS.map((option) => ({ value: option.id, label: option.label }))}
        onChange={choose}
      />
    </SettingsRow>
  )
}
