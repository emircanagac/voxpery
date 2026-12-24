import { useLayoutEffect, useRef, type RefObject } from 'react'

const EDGE_GAP_PX = 8

/**
 * Scrolls a list to its active item once each time another item becomes active, for example after
 * quick search opened it. Items carry `data-item-id`. The list stays where the user scrolls it.
 */
export function useRevealActiveItem(scrollerRef: RefObject<HTMLElement | null>, activeId: string | null) {
  const revealedIdRef = useRef<string | null>(null)
  // Without dependencies: the item may render some time after it became active.
  useLayoutEffect(() => {
    if (revealedIdRef.current === activeId) return
    const scroller = scrollerRef.current
    const item = scroller?.querySelector(`[data-item-id="${activeId}"]`)
    if (activeId && (!scroller || !item || scroller.clientHeight === 0)) return
    revealedIdRef.current = activeId
    if (!scroller || !item) return
    const list = scroller.getBoundingClientRect()
    const row = item.getBoundingClientRect()
    if (row.top < list.top + EDGE_GAP_PX) scroller.scrollTop -= list.top + EDGE_GAP_PX - row.top
    else if (row.bottom > list.bottom - EDGE_GAP_PX) scroller.scrollTop += row.bottom - list.bottom + EDGE_GAP_PX
  })
}
