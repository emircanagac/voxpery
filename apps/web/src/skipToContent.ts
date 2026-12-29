/**
 * Moves the focus to the open conversation or page: the lists of servers and channels in front of
 * it are passed. Returns false where there is only the shell yet, so the link's own target is used.
 */
export function skipToContent(): boolean {
  const content = [...document.querySelectorAll<HTMLElement>('.chat-area, .social-content--friends')]
    .find((element) => element.getClientRects().length > 0)
  if (!content) return false
  content.tabIndex = -1
  content.addEventListener('blur', () => content.removeAttribute('tabindex'), { once: true })
  content.focus({ preventScroll: true })
  return true
}
