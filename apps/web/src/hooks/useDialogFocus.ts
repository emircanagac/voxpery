import { useEffect, type RefObject } from 'react'

type ElementRef = RefObject<HTMLElement | null>
type DialogScope = { root: HTMLElement; last?: HTMLElement }
const scopes: DialogScope[] = []
const backgroundInert = new Map<HTMLElement, string | null>()
const focusableSelector = 'button, a[href], input, select, textarea, [tabindex]'

function roots(scope: DialogScope) {
  // A menu opened from the dialog is a layer of its own beside it.
  return [scope.root, ...document.querySelectorAll<HTMLElement>('[data-menu-layer]')].filter((root) => root.isConnected)
}

function contains(scope: DialogScope, target: Node | null) {
  return !!target && roots(scope).some(root => root.contains(target))
}

function focusable(scope: DialogScope) {
  return roots(scope).flatMap(root => Array.from(root.querySelectorAll<HTMLElement>(focusableSelector)))
    .filter(element => element.tabIndex >= 0 && !element.matches(':disabled')
      && !element.closest('[inert]') && element.getClientRects().length > 0)
}

/** A dialog may name the control, or the part, that is used first; its close button comes before that in the page. */
function focusFirst(scope: DialogScope) {
  const elements = focusable(scope)
  ;(elements.find((element) => element.matches('[data-first-focus]')) ?? elements.find((element) => element.closest('[data-first-focus]')) ?? elements[0] ?? scope.root).focus({ preventScroll: true })
}

function restoreInert() {
  for (const [element, original] of backgroundInert) {
    if (original === null) element.removeAttribute('inert')
    else element.setAttribute('inert', original)
  }
  backgroundInert.clear()
}

// The top dialog owns focus and its portals; nested cleanup must not leave the app inert.
function updateBackground() {
  restoreInert()
  const scope = scopes.at(-1)
  if (!scope) return
  const allowed = roots(scope)
  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement) || allowed.some(root => child.contains(root))) continue
    backgroundInert.set(child, child.getAttribute('inert'))
    child.setAttribute('inert', '')
  }
}

function handleTab(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.defaultPrevented) return
  const scope = scopes.at(-1)
  if (!scope) return
  const elements = focusable(scope)
  const first = elements[0]
  const last = elements.at(-1)
  const active = document.activeElement
  if (!first || !contains(scope, active) || !elements.includes(active as HTMLElement)
    || (event.shiftKey ? active === first : active === last)) {
    event.preventDefault()
    ;(event.shiftKey ? last ?? scope.root : first ?? scope.root).focus({ preventScroll: true })
  }
}

/**
 * With its focused control disabled, a dialog has no focus of its own for a while and the page body
 * gets the keys. Escape still belongs to the dialog.
 */
function handleLostEscape(event: KeyboardEvent) {
  const scope = scopes.at(-1)
  if (event.key !== 'Escape' || !scope || event.target !== document.body) return
  event.stopImmediatePropagation()
  const passedOn = new KeyboardEvent('keydown', { key: event.key, code: event.code, bubbles: true, cancelable: true })
  if (!scope.root.dispatchEvent(passedOn)) event.preventDefault()
}

function handleFocus(event: FocusEvent) {
  const scope = scopes.at(-1)
  if (!scope) return
  if (!contains(scope, event.target as Node | null)) focusFirst(scope)
  else scope.last = event.target as HTMLElement
}

/** The control that took the place of a removed one: the next in the same list, else the one before it. */
function nearestTo(record: MutationRecord, scope: DialogScope) {
  const elements = focusable(scope)
  let before = record.previousSibling?.isConnected ? record.previousSibling : null
  for (let parent: Node | null = record.target; parent && contains(scope, parent); parent = parent.parentNode) {
    const inside = elements.filter(element => parent!.contains(element))
    const next = inside.find(element => !before
      || (!before.contains(element) && !!(before.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)))
    if (next ?? inside.at(-1)) return next ?? inside.at(-1)
    before = parent as ChildNode
  }
  return undefined
}

/**
 * The browser drops the focus when the focused control is removed or disabled. Puts it back: on the
 * same control once it is enabled again, or on the one nearest to where it was.
 */
function recoverFocus(records: MutationRecord[]) {
  const scope = scopes.at(-1)
  const last = scope?.last
  if (!scope || !last || (document.activeElement && document.activeElement !== document.body)) return
  if (contains(scope, last)) {
    if (!last.matches(':disabled')) last.focus({ preventScroll: true })
    return
  }
  const record = [...records].reverse().find(({ target, removedNodes }) => contains(scope, target)
    && Array.from(removedNodes).some(node => node.contains(last)))
  if (record) (nearestTo(record, scope) ?? scope.root).focus({ preventScroll: true })
}

export function useDialogFocus(ref: ElementRef, enabled: boolean, fallback?: ElementRef) {
  useEffect(() => {
    const root = ref.current
    if (!enabled || !root) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const fallbackTarget = fallback?.current
    const scope: DialogScope = { root }
    scopes.push(scope)
    updateBackground()
    focusFirst(scope)
    document.addEventListener('keydown', handleLostEscape, true)
    document.addEventListener('keydown', handleTab)
    document.addEventListener('focusin', handleFocus)
    const observer = new MutationObserver(updateBackground)
    observer.observe(document.body, { childList: true })
    const recovery = new MutationObserver(recoverFocus)
    recovery.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
    return () => {
      observer.disconnect()
      recovery.disconnect()
      const wasTop = scopes.at(-1) === scope
      scopes.splice(scopes.indexOf(scope), 1)
      updateBackground()
      if (!scopes.length) {
        document.removeEventListener('keydown', handleLostEscape, true)
        document.removeEventListener('keydown', handleTab)
        document.removeEventListener('focusin', handleFocus)
      }
      if (!wasTop) return
      const parent = scopes.at(-1)
      if (previousFocus?.isConnected && previousFocus !== document.body && previousFocus.getClientRects().length > 0 && !previousFocus.closest('[inert]')
        && (!parent || contains(parent, previousFocus))) {
        previousFocus.focus({ preventScroll: true })
      } else if (parent) {
        if (parent.last && focusable(parent).includes(parent.last)) parent.last.focus({ preventScroll: true })
        else focusFirst(parent)
      } else if (!fallbackTarget && previousFocus && previousFocus !== document.body) {
        // The opener is gone, such as the row of a deleted message: start again at the page content.
        const content = document.getElementById('app-content')
        if (!content) return
        content.tabIndex = -1
        content.addEventListener('blur', () => content.removeAttribute('tabindex'), { once: true })
        content.focus({ preventScroll: true })
      } else if (fallbackTarget?.isConnected && !fallbackTarget.closest('[inert]')) {
        fallbackTarget.focus({ preventScroll: true })
      }
    }
  }, [enabled, fallback, ref])
}
