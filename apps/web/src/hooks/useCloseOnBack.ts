import { useEffect, useRef } from 'react'
import { goBackBy, isTravelling, onOverlayEntry, OVERLAY_KEY, wentBackByItself } from './backEntries'
import { useCompactLayout } from './useCompactLayout'

/** What is open now, the topmost last. Together they own one entry of the history. */
const overlays: { close: () => void }[] = []
let settling: ReturnType<typeof setTimeout> | undefined

/** Later, because a menu often closes in the same step in which a window or another page opens. */
export function settleSoon() {
  clearTimeout(settling)
  settling = setTimeout(() => {
    // `onPopState` comes back here.
    if (isTravelling()) return
    if (overlays.length > 0 && !onOverlayEntry()) {
      window.history.pushState({ ...(window.history.state as object | null), [OVERLAY_KEY]: true }, '')
    } else if (overlays.length === 0 && onOverlayEntry()) {
      goBackBy(1)
    }
  })
}

function onPopState() {
  // A picker that a menu opens a moment later is there before the entry of the menu is gone. An
  // entry left behind by a menu that opened another page is stepped over by `settleSoon`.
  if (!wentBackByItself() && !onOverlayEntry()) overlays.at(-1)?.close()
  settleSoon()
}

function open(overlay: { close: () => void }) {
  if (overlays.length === 0) window.addEventListener('popstate', onPopState)
  overlays.push(overlay)
  settleSoon()
  return () => {
    overlays.splice(overlays.indexOf(overlay), 1)
    settleSoon()
  }
}

/**
 * On phones the back button closes the topmost menu, picker, card or dialog instead of leaving the
 * page behind it. Full-screen windows with pages of their own use `useBackLayers`.
 */
export function useCloseOnBack(onClose: () => void, enabled = true) {
  const compact = useCompactLayout()
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  const active = compact && enabled
  useEffect(() => active ? open({ close: () => close.current() }) : undefined, [active])
}
