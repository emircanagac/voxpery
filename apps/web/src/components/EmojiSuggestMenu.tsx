import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { emojiShortcode } from '../emojiCatalog'
import type { EmojiSuggest } from '../hooks/useEmojiSuggest'
import { t } from '../i18n'

const GAP = 6
const MAX_HEIGHT = 302

/**
 * The emoji offered for the name being typed. It lies over the message box; `floating` puts it beside
 * the field instead, on the side with more room, for a field inside the message list.
 */
export default function EmojiSuggestMenu({ suggest, floating = false }: { suggest: EmojiSuggest; floating?: boolean }) {
  const { activeIndex, choose, fieldRef, listId, options } = suggest
  const listRef = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; width: number; maxHeight: number; top?: number; bottom?: number } | null>(null)

  useEffect(() => {
    listRef.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  useLayoutEffect(() => {
    if (!floating) return
    const update = () => {
      const field = fieldRef.current?.getBoundingClientRect()
      if (!field) return
      // A phone's keyboard makes the visible part of the page smaller, not the page.
      const height = window.visualViewport?.height ?? window.innerHeight
      const above = field.top - GAP - 8
      const below = height - field.bottom - GAP - 8
      const side = below >= above ? { top: field.bottom + GAP } : { bottom: window.innerHeight - field.top + GAP }
      setPlace({ left: field.left, width: field.width, maxHeight: Math.min(MAX_HEIGHT, Math.max(above, below)), ...side })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    window.visualViewport?.addEventListener('resize', update)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      window.visualViewport?.removeEventListener('resize', update)
    }
  }, [fieldRef, floating])

  const list = (
    <div
      ref={listRef}
      id={listId}
      className={`mention-suggest-menu${floating ? ' is-floating' : ''}`}
      style={floating ? place ?? { visibility: 'hidden' } : undefined}
      role="listbox"
      aria-label={t('Emoji suggestions')}
    >
      {options.map((option, index) => (
        <button
          key={option.emoji}
          type="button"
          className={`mention-suggest-item ${index === activeIndex ? 'active' : ''}`}
          id={`${listId}-${index}`}
          role="option"
          aria-selected={index === activeIndex}
          tabIndex={-1}
          // The field keeps the focus, and on a phone its keyboard.
          onMouseDown={(event) => {
            event.preventDefault()
            choose(option)
          }}
        >
          <span className="mention-suggest-emoji" aria-hidden="true">{option.emoji}</span>
          <span className="mention-suggest-name">{emojiShortcode(option)}</span>
        </button>
      ))}
    </div>
  )
  return floating ? createPortal(list, document.body) : list
}
