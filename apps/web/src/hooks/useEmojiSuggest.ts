import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from 'react'
import type { EmojiOption } from '../emoji'
import { suggestEmoji, useEmojiCatalog } from '../emojiCatalog'

const MAX_SUGGESTIONS = 8

/**
 * A name being typed after a colon: `:sm`, `:+1` or the whole `:smile:`. The colon follows a space, a
 * bracket, a quote or another emoji, so times (21:30) and links do not count, and neither do faces
 * such as `:)`, `:D` and `:-P`.
 */
const TYPED_NAME = /(?:^|[\s([{"'*~|]|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\uFE0F)(:([\p{L}][\p{L}\p{M}\d_+-]{1,31}|[+-]1):?)$/u

type TypedName = { start: number; text: string; name: string }

export function typedEmojiName(value: string, cursor: number | null): TypedName | null {
  if (cursor === null) return null
  const match = TYPED_NAME.exec(value.slice(0, cursor))
  return match ? { start: cursor - match[1].length, text: match[1], name: match[2] } : null
}

/**
 * Emoji offered while a name is typed after a colon. The arrow keys move in the list, Enter and Tab
 * add the emoji, Escape closes it; with nothing to offer every key keeps its meaning.
 */
export function useEmojiSuggest(
  value: string,
  fieldRef: RefObject<HTMLTextAreaElement | null>,
  onChange: (value: string, cursor: number) => void,
) {
  const listId = useId()
  const [typed, setTyped] = useState<TypedName | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  // The text can change from outside too: sent, or another conversation opened.
  const current = typed && value.startsWith(typed.text, typed.start) ? typed : null
  const catalog = useEmojiCatalog(!!current)
  const name = current?.name
  const options = useMemo(() => (name && catalog ? suggestEmoji(catalog.all, name, MAX_SUGGESTIONS) : []), [catalog, name])
  const open = options.length > 0

  const close = () => setTyped(null)

  const track = (text: string, cursor: number | null) => {
    const next = typedEmojiName(text, cursor)
    if (next?.start === typed?.start && next?.text === typed?.text) return
    setTyped(next)
    setActiveIndex(0)
  }

  const choose = (option: EmojiOption) => {
    if (!current) return
    const after = value.slice(current.start + current.text.length)
    const added = /^\s/.test(after) ? option.emoji : `${option.emoji} `
    const cursor = current.start + added.length
    onChange(`${value.slice(0, current.start)}${added}${after}`, cursor)
    close()
    requestAnimationFrame(() => {
      fieldRef.current?.focus()
      fieldRef.current?.setSelectionRange(cursor, cursor)
    })
  }

  /** Whether the key was for the list. */
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || event.nativeEvent.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false
    if (event.key === 'ArrowDown') setActiveIndex((index) => (index + 1) % options.length)
    else if (event.key === 'ArrowUp') setActiveIndex((index) => (index - 1 + options.length) % options.length)
    else if (event.key === 'Enter' || event.key === 'Tab') choose(options[activeIndex] ?? options[0])
    else if (event.key === 'Escape') close()
    else return false
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  return {
    open, options, activeIndex, listId, fieldRef, track, choose, close, handleKeyDown,
    controls: open ? listId : undefined,
    activeDescendant: open ? `${listId}-${activeIndex}` : undefined,
  }
}

export type EmojiSuggest = ReturnType<typeof useEmojiSuggest>
