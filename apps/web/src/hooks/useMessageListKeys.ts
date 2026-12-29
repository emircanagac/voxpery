import { useCallback, useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from 'react'

const CONTROLS = 'button, a[href], input, select, textarea, audio[controls], video[controls], [tabindex]'
const ROW = '[data-message-id]'
/** A row that is not drawn yet needs some frames after the list is scrolled to it. */
const ROW_FRAMES = 60

function controlsOf(row: HTMLElement): HTMLElement[] {
  return [...row.querySelectorAll<HTMLElement>(CONTROLS)]
    .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0)
}

/**
 * Focuses a row, which takes no part in the Tab order; `label` is what screen readers say. The row
 * stays able to take the focus, so that a menu opened from it can give it back.
 */
function focusRow(row: HTMLElement, label: string) {
  if (document.activeElement === row) return
  row.tabIndex = -1
  row.setAttribute('role', 'article')
  row.setAttribute('aria-label', label)
  row.focus({ preventScroll: true })
}

/** Leaves the list with the browser's own Tab step: `edge` stands right after the messages. */
function leaveThrough(edge: HTMLElement | null) {
  edge?.focus({ preventScroll: true })
}

/**
 * The message list is one stop in the Tab order. From it, the arrow keys go from message to
 * message; Tab then reaches the controls of the chosen message, and leaves the list after them.
 */
export function useMessageListKeys({ listRef, edgeRef, count, labelOf, onShow, onLeaveUp, onOpenMenu, focusComposer }: {
  listRef: RefObject<HTMLElement | null>
  /** An empty element right after the messages. */
  edgeRef: RefObject<HTMLElement | null>
  count: number
  labelOf: (index: number) => string
  /** Scrolls so that the message is drawn. */
  onShow: (index: number) => void
  /** The reader goes back in the conversation, so new messages must not pull the list down. */
  onLeaveUp: () => void
  onOpenMenu: (index: number, row: HTMLElement) => void
  focusComposer: () => void
}) {
  const tabbing = useRef(false)
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => { tabbing.current = event.key === 'Tab' }
    const onPointerDown = () => { tabbing.current = false }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [])

  const goTo = useCallback((index: number, step: number, frames = ROW_FRAMES) => {
    const list = listRef.current
    const row = list?.querySelector<HTMLElement>(`${ROW}[data-index="${index}"]`)
    if (row) {
      // Messages folded behind "Blocked messages" have no height of their own.
      const next = index + step
      if (step !== 0 && row.offsetHeight < 2 && next >= 0 && next < count) {
        goTo(next, step)
        return
      }
      focusRow(row, labelOf(index))
      row.scrollIntoView({ block: 'nearest' })
      return
    }
    if (!list || frames === 0) return
    if (frames === ROW_FRAMES) onShow(index)
    requestAnimationFrame(() => goTo(index, step, frames - 1))
  }, [count, labelOf, listRef, onShow])

  /** The newest message in view, where reading with the arrow keys begins. */
  const newestInView = useCallback(() => {
    const list = listRef.current
    if (!list) return -1
    const bottom = list.getBoundingClientRect().bottom
    const seen = [...list.querySelectorAll<HTMLElement>(ROW)]
      .filter((row) => row.getBoundingClientRect().top < bottom - 8)
      .map((row) => Number(row.dataset.index))
    return Math.max(-1, ...seen)
  }, [listRef])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    const list = listRef.current
    if (event.defaultPrevented || !list || event.altKey || event.ctrlKey || event.metaKey) return
    const row = target.closest<HTMLElement>(ROW)
    const onList = target === list
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0

    if (event.key === 'Tab') {
      if (row) {
        const stops = [row, ...controlsOf(row)]
        for (let at = stops.indexOf(target) + (event.shiftKey ? -1 : 1); at >= 0 && at < stops.length; at += event.shiftKey ? -1 : 1) {
          if (at === 0) focusRow(row, labelOf(Number(row.dataset.index)))
          else stops[at].focus()
          if (document.activeElement === stops[at]) {
            event.preventDefault()
            return
          }
        }
        if (event.shiftKey) {
          event.preventDefault()
          list.focus({ preventScroll: true })
        } else leaveThrough(edgeRef.current)
      } else if (!event.shiftKey && target.compareDocumentPosition(edgeRef.current ?? target) & Node.DOCUMENT_POSITION_FOLLOWING) {
        // From the list itself its other controls, such as "Load older messages", come first.
        const next = onList && [...list.querySelectorAll<HTMLElement>(CONTROLS)].find((element) => element.getClientRects().length > 0)
        if (!next || next.closest(ROW)) leaveThrough(edgeRef.current)
      }
      return
    }

    if (event.shiftKey || count === 0 || (!onList && target !== row)) return
    const index = row ? Number(row.dataset.index) : -1
    if (onList && step !== 0) {
      event.preventDefault()
      if (step < 0) onLeaveUp()
      goTo(newestInView(), -1)
    } else if (row && step !== 0) {
      event.preventDefault()
      if (step < 0) onLeaveUp()
      if (index + step >= count) focusComposer()
      else goTo(Math.max(0, index + step), step)
    } else if (row && (event.key === 'Home' || event.key === 'End')) {
      event.preventDefault()
      if (event.key === 'Home') onLeaveUp()
      goTo(event.key === 'Home' ? 0 : count - 1, event.key === 'Home' ? 1 : -1)
    } else if (row && event.key === 'Enter') {
      event.preventDefault()
      onOpenMenu(index, row)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      focusComposer()
    }
  }

  /** Shift+Tab from below lands on a control of the last message; the list itself is the stop. */
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const list = listRef.current
    if (!tabbing.current || !list || list.contains(event.relatedTarget as Node | null)) return
    if ((event.target as HTMLElement).closest(ROW)) list.focus({ preventScroll: true })
  }

  return { onKeyDown, onFocus }
}
