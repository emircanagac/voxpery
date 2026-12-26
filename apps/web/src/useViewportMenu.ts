import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

export interface MenuAnchor {
  /** Gets the focus back when the menu closes. Without `point` the menu sits next to it. */
  trigger: HTMLElement
  /** Where the pointer was, for a menu opened with a right-click. */
  point?: { x: number; y: number }
  /** Which side of the trigger is tried first. */
  side?: 'below' | 'above' | 'beside'
  align?: 'start' | 'end'
  /** At least as wide as the trigger. */
  matchWidth?: boolean
  /** Opened with the keyboard: the first action takes the focus. */
  keyboard?: boolean
  /** The trigger is a button that opens and closes the menu, so a press on it is not "outside". */
  toggles?: boolean
}

const PAD = 8
const GAP = 4

/** Places an open menu next to its trigger or at the pointer, always whole inside the window. */
export default function useViewportMenu(anchor: MenuAnchor | null) {
  const ref = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties | null>(null)
  const x = anchor?.point?.x
  const y = anchor?.point?.y
  const { trigger, side = 'below', align = 'start', matchWidth } = anchor ?? {}

  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu || !trigger) return

    const reposition = () => {
      const viewport = window.visualViewport
      const minX = (viewport?.offsetLeft ?? 0) + PAD
      const minY = (viewport?.offsetTop ?? 0) + PAD
      const maxWidth = Math.max(0, (viewport?.width ?? window.innerWidth) - PAD * 2)
      let maxHeight = Math.max(0, (viewport?.height ?? window.innerHeight) - PAD * 2)
      const rect = menu.getBoundingClientRect()
      const row = trigger.getBoundingClientRect()
      const minWidth = matchWidth ? Math.min(row.width, maxWidth) : undefined
      const width = Math.min(Math.max(rect.width, minWidth ?? 0), maxWidth)
      const naturalHeight = Math.max(rect.height, menu.scrollHeight)
      const clampX = (left: number) => Math.max(minX, Math.min(left, minX + maxWidth - width))
      const clampY = (top: number) => Math.max(minY, Math.min(top, minY + maxHeight - Math.min(naturalHeight, maxHeight)))
      let left: number
      let top: number
      if (x !== undefined && y !== undefined) {
        left = clampX(x)
        top = clampY(y)
      } else if (side === 'beside') {
        const fitsRight = row.right + GAP + width <= minX + maxWidth
        left = clampX(fitsRight ? row.right + GAP : row.left - GAP - width)
        top = clampY(row.top)
      } else {
        const endY = minY + maxHeight
        const below = Math.max(minY, Math.min(endY, row.bottom + GAP))
        const above = Math.max(minY, Math.min(endY, row.top - GAP))
        const belowSpace = endY - below
        const aboveSpace = above - minY
        // Keep the trigger readable; flip or scroll the menu instead of covering it.
        const first = side === 'above' ? aboveSpace : belowSpace
        const second = side === 'above' ? belowSpace : aboveSpace
        const usesFirst = naturalHeight <= first || (naturalHeight > second && first >= second)
        const opensBelow = usesFirst === (side === 'below')
        maxHeight = opensBelow ? belowSpace : aboveSpace
        left = clampX(align === 'end' ? row.right - width : row.left)
        top = opensBelow ? below : above - Math.min(naturalHeight, maxHeight)
      }
      const next = { left, top, minWidth, maxWidth, maxHeight }
      setStyle((current) => current && Object.entries(next).every(([key, value]) => current[key as keyof CSSProperties] === value) ? current : next)
    }

    reposition()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reposition) : null
    observer?.observe(menu)
    window.addEventListener('resize', reposition)
    window.visualViewport?.addEventListener('resize', reposition)
    window.visualViewport?.addEventListener('scroll', reposition)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', reposition)
      window.visualViewport?.removeEventListener('resize', reposition)
      window.visualViewport?.removeEventListener('scroll', reposition)
    }
  }, [x, y, trigger, side, align, matchWidth])

  return { ref, style: style ?? { left: PAD, top: PAD, visibility: 'hidden' as const } }
}
