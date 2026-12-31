/** Marks the history entry that belongs to the open menus and dialogs (`useCloseOnBack`). */
export const OVERLAY_KEY = 'voxperyOverlay'

export const onOverlayEntry = () => !!(window.history.state as Record<string, unknown> | null)?.[OVERLAY_KEY]

let travelling = false
let arrived = false
// Here, before any window or menu listens, so that all of them find it done.
window.addEventListener('popstate', () => {
  arrived = travelling
  travelling = false
}, true)

/**
 * Goes back in the history without the user asking for it. The browser does this later and reports
 * it with `popstate`; until then the current entry is on its way out, and nothing else may move.
 */
export function goBackBy(steps: number) {
  travelling = true
  window.history.go(-steps)
}

export const isTravelling = () => travelling

/** For `popstate` listeners: the page went back by itself, not the user, so nothing has to close. */
export const wentBackByItself = () => arrived
