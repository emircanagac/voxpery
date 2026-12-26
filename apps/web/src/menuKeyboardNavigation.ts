import type { KeyboardEvent } from 'react'

const NAVIGATION_KEYS = ['ArrowDown', 'ArrowUp', 'Home', 'End']

export function isMenuNavigationKey(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>) {
  return NAVIGATION_KEYS.includes(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
}

/** Moves the focus to the next, previous, first or last action of a menu. */
export function focusMenuAction(menu: HTMLElement, key: string) {
  const actions = Array.from(menu.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type="range"]')).filter(action => {
    if (action.disabled || action.getAttribute('aria-disabled') === 'true') return false
    for (let node: HTMLElement | null = action; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (node.hidden || node.inert || node.getAttribute('aria-hidden') === 'true'
        || style.display === 'none' || style.visibility === 'hidden') return false
      if (node === menu) break
    }
    return true
  })
  if (!actions.length) return false

  const active = document.activeElement
  const current = actions.findIndex(action => action === active || action.contains(active))
  const index = key === 'Home' ? 0
    : key === 'End' ? actions.length - 1
      : key === 'ArrowDown' ? (current + 1) % actions.length
        : current < 0 ? actions.length - 1 : (current + actions.length - 1) % actions.length
  actions[index].focus({ preventScroll: true })
  actions[index].scrollIntoView?.({ block: 'nearest' })
  return true
}

export function handleMenuKeyboardNavigation(event: KeyboardEvent<HTMLElement>) {
  if (!isMenuNavigationKey(event)) return
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const slider = target instanceof HTMLInputElement && target.type === 'range'
  // A slider keeps Home and End; left and right change its value, up and down leave it.
  if (slider ? !event.key.startsWith('Arrow') : target.closest('input, select, textarea, [contenteditable]:not([contenteditable="false"])')) return
  if (!focusMenuAction(event.currentTarget, event.key)) return
  event.preventDefault()
  event.stopPropagation()
}

/** The keys that open the menu of a focused row. */
export function isContextMenuKey(event: Pick<KeyboardEvent, 'key' | 'shiftKey'>) {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)
}
