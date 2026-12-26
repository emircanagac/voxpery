import { useEffect, useRef, useState } from 'react'

const LAYER_KEY = 'voxperyLayer'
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
      setTimeout(() => {
        const extra = currentLayer() - (base.current ?? 0)
        if (!alive.current && extra > 0) window.history.go(-extra)
      })
    }
  }, [])

  useEffect(() => {
    if (ignored.current > 0) return
    const start = (base.current ??= currentLayer())
    const layer = currentLayer() - start
    if (layer > depth) {
      ignored.current += 1
      window.history.go(depth - layer)
      return
    }
    for (let next = layer + 1; next <= depth; next += 1) {
      window.history.pushState({ ...(window.history.state as object | null), [LAYER_KEY]: start + next }, '')
    }
  }, [depth, steps])
}
