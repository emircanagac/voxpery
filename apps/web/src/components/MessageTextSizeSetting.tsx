import { useState } from 'react'
import { getMessageTextSize, MESSAGE_TEXT_SIZE_OPTIONS, setMessageTextSize, type MessageTextSize } from '../messageTextSize'

/** Appearance setting for the size of message text, with a sample message drawn at that size. */
export default function MessageTextSizeSetting() {
  const [size, setSize] = useState<MessageTextSize>(() => getMessageTextSize())
  const choose = (next: MessageTextSize) => {
    setSize(next)
    setMessageTextSize(next)
  }
  return (
    <div className="message-text-size-setting">
      <div className="theme-settings-copy">
        <strong id="message-text-size-title">Message text size</strong>
        <span>Changes messages only; channel and member lists keep their size. Saved on this device.</span>
      </div>
      <div className="theme-mode-control message-text-size-options" role="radiogroup" aria-labelledby="message-text-size-title">
        {MESSAGE_TEXT_SIZE_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={size === option.id}
            aria-pressed={size === option.id}
            onClick={() => choose(option.id)}
          >
            {option.label} · {option.px}
          </button>
        ))}
      </div>
      <div className="message-text-size-preview" aria-label="Message text preview">
        <div className="message-header">
          <span className="message-author">Kai</span>
          <span className="message-timestamp">Today at 21:04</span>
        </div>
        <div className="message-text">Is everyone in for the match tonight? I&apos;ll open the voice channel at nine.</div>
      </div>
    </div>
  )
}
