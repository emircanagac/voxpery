import { useCallback, useEffect, useMemo, useState } from 'react'

/** What belongs to the open list although it stands elsewhere: its button, menus and dialogs. */
const PART_OF_DRAWER = '.member-sidebar, .chat-header-member-btn, [data-menu-layer], [role="dialog"]'

/**
 * The member list over the chat, in windows without room for a right column. A click outside,
 * Escape, another place (`place`) and leaving that layout close it.
 */
export function useMemberDrawer(isEnabled: boolean, place: string | null) {
  const [openIn, setOpenIn] = useState<{ place: string | null } | null>(null)
  if (openIn && (!isEnabled || openIn.place !== place)) setOpenIn(null)
  const isOpen = !!openIn

  useEffect(() => {
    if (!isOpen) return
    const close = () => setOpenIn(null)
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest(PART_OF_DRAWER)) close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('[data-menu-layer], [role="dialog"]')) return
      event.preventDefault()
      close()
      document.querySelector<HTMLElement>('.chat-header-member-btn')?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [isOpen])

  const toggle = useCallback(() => setOpenIn((open) => (open ? null : { place })), [place])
  return useMemo(() => ({ isOpen, toggle }), [isOpen, toggle])
}
