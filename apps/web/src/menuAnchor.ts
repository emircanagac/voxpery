import type { KeyboardEvent, MouseEvent } from 'react'
import type { MenuAnchor } from './useViewportMenu'

/** A right-click or long press: the menu opens at the pointer. The menu key sends the same event without one. */
export function pointerAnchor(event: MouseEvent<HTMLElement>): MenuAnchor {
  const { button, ctrlKey, pointerType } = event.nativeEvent as PointerEvent
  // Chromium names no button for the menu key; Firefox names no pointer.
  if (button === -1 || (button === 0 && !ctrlKey && !pointerType)) {
    const focused = document.activeElement
    const inside = focused instanceof HTMLElement && event.currentTarget.contains(focused)
    return { trigger: inside ? focused : event.currentTarget, keyboard: true }
  }
  return { trigger: event.currentTarget, point: { x: event.clientX, y: event.clientY } }
}

/** The menu key on a focused row: the menu opens under the row. */
export function rowAnchor(event: KeyboardEvent<HTMLElement>): MenuAnchor {
  return { trigger: event.currentTarget, keyboard: true }
}

/** A button that opens and closes its menu. A click made with Enter or Space has no click count. */
export function buttonAnchor(event: MouseEvent<HTMLElement>, options: Pick<MenuAnchor, 'side' | 'align' | 'matchWidth'> = {}): MenuAnchor {
  return { trigger: event.currentTarget, toggles: true, keyboard: event.detail === 0, ...options }
}
