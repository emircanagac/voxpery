import { useEffect, useRef, useState } from 'react'
import { goBackBy, isTravelling, onOverlayEntry, OVERLAY_KEY } from './backEntries'
import { settleSoon } from './useCloseOnBack'

const LAYER_KEY = 'voxperyLayer'
/** A menu or dialog over the window has the top entry, which goes with it. */
const removeLayers = (count: number) => goBackBy(count + Number(onOverlayEntry()))
const currentLayer = () => Number((window.history.state as Record<string, unknown> | null)?.[LAYER_KEY]) || 0

/**
 * Lets the back button of a phone step out of an open window instead of leaving the page behind it.
 * The history gets one entry per open layer (`depth`): 1 for a window, 2 for a page inside it.
 * `onBack` closes the top layer; closing it another way takes the entry out again.
 */
export function useBackLayers(depth: number, onBack: () => void) {
  const base = useRef<number | null>(null)
  const alive = useRef(false)
  const back = useRef(onBack)
  const wanted = useRef(depth)
  const ignored = useRef(0)
  /** Layers closed while the browser was on its way to another entry. */
  const waiting = useRef(false)
  const [steps, setSteps] = useState(0)

  useEffect(() => {
    back.current = onBack
    wanted.current = depth
  })

  useEffect(() => {
    base.current ??= currentLayer()
    alive.current = true
    const onPopState = () => {
      if (ignored.current > 0) {
        ignored.current -= 1
        // The windows may have changed again while the browser was on its way.
        setSteps((count) => count + 1)
        return
      }
      if (waiting.current) {
        waiting.current = false
        setSteps((count) => count + 1)
        return
      }
      if (currentLayer() - (base.current ?? 0) >= wanted.current) return
      back.current()
      // A window that stayed open, to ask about unsaved work, gets its entry back.
      setSteps((count) => count + 1)
    }
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('popstate', onPopState)
      alive.current = false
      // Later, so that a page opened by the same click is not left again.
      const leave = () => {
        const extra = currentLayer() - (base.current ?? 0)
        if (alive.current || extra <= 0) return
        if (isTravelling()) window.addEventListener('popstate', () => setTimeout(leave), { once: true })
        else removeLayers(extra)
      }
      setTimeout(leave)
    }
  }, [])

  useEffect(() => {
    if (ignored.current > 0) return
    const start = (base.current ??= currentLayer())
    const layer = currentLayer() - start
    if (layer > depth) {
      if (isTravelling()) {
        waiting.current = true
        return
      }
      ignored.current += 1
      removeLayers(layer - depth)
      return
    }
    for (let next = layer + 1; next <= depth; next += 1) {
      const state = { ...(window.history.state as object | null), [OVERLAY_KEY]: undefined, [LAYER_KEY]: start + next }
      // A window takes the entry of the menu that opened it. A dialog still open gets a new one above.
      if (onOverlayEntry()) window.history.replaceState(state, '')
      else window.history.pushState(state, '')
    }
    settleSoon()
  }, [depth, steps])
}
