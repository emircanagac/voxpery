import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'

const MAX_SCALE = 5
const CLICK_SCALE = 2.5
const DRAG_MIN_PX = 4

export interface ZoomView { scale: number; x: number; y: number }
const FITTED: ZoomView = { scale: 1, x: 0, y: 0 }

const between = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value))

/**
 * The view after zooming to `scale` while the point (`atX`, `atY`), measured from the middle of the
 * stage, stays where it is. The picture is kept from leaving the stage.
 */
export function zoomedAt(view: ZoomView, scale: number, atX: number, atY: number, picture: { width: number; height: number }, stage: { width: number; height: number }): ZoomView {
  const next = Math.min(MAX_SCALE, Math.max(1, scale))
  if (next === 1) return FITTED
  const ratio = next / view.scale
  return kept({ scale: next, x: atX - (atX - view.x) * ratio, y: atY - (atY - view.y) * ratio }, picture, stage)
}

/** Moves the picture back until no empty space is left on a side it could fill. */
export function kept(view: ZoomView, picture: { width: number; height: number }, stage: { width: number; height: number }): ZoomView {
  return {
    scale: view.scale,
    x: between(view.x, Math.max(0, (picture.width * view.scale - stage.width) / 2)),
    y: between(view.y, Math.max(0, (picture.height * view.scale - stage.height) / 2)),
  }
}

/**
 * Zoom for the open picture with a mouse or the keyboard: a click, the wheel, +, - and 0; dragging
 * moves it. Touch is left to the browser, whose two-finger zoom enlarges the whole page.
 */
export function useImageZoom(pictureId: string) {
  const [state, setState] = useState<{ id: string; view: ZoomView }>({ id: pictureId, view: FITTED })
  // Another picture starts fitted again.
  const view = state.id === pictureId ? state.view : FITTED
  const stageRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const drag = useRef<{ x: number; y: number; view: ZoomView; moved: boolean } | null>(null)

  const change = useCallback((update: (view: ZoomView, picture: { width: number; height: number }, stage: DOMRect) => ZoomView) => {
    const [image, stage] = [imageRef.current, stageRef.current]
    if (!image || !stage) return
    const picture = { width: image.offsetWidth, height: image.offsetHeight }
    setState((current) => ({
      id: pictureId,
      view: update(current.id === pictureId ? current.view : FITTED, picture, stage.getBoundingClientRect()),
    }))
  }, [pictureId])

  const zoomBy = useCallback((factor: number, at?: { clientX: number; clientY: number }) => change((current, picture, stage) => zoomedAt(
    current,
    current.scale * factor,
    at ? at.clientX - stage.left - stage.width / 2 : 0,
    at ? at.clientY - stage.top - stage.height / 2 : 0,
    picture,
    stage,
  )), [change])
  const reset = useCallback(() => setState({ id: pictureId, view: FITTED }), [pictureId])
  const zoomed = view.scale > 1
  const toggle = useCallback((at?: { clientX: number; clientY: number }) => zoomed ? reset() : zoomBy(CLICK_SCALE, at), [reset, zoomBy, zoomed])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      zoomBy(Math.exp(-event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 0.05 : 0.002)), event)
    }
    // React listens passively, which cannot keep the page from scrolling.
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === '+' || event.key === '=') zoomBy(1.5)
      else if (event.key === '-') zoomBy(1 / 1.5)
      else if (event.key === '0') reset()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [reset, zoomBy])

  // A smaller window moves the edges of the stage: the picture must not leave empty space there.
  useEffect(() => {
    if (!zoomed) return
    const onResize = () => change((current, picture, stage) => kept(current, picture, stage))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [change, zoomed])

  const imageProps = {
    ref: imageRef,
    style: zoomed ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` } : undefined,
    onPointerDown: (event: PointerEvent<HTMLImageElement>) => {
      if (event.pointerType === 'touch' || event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { x: event.clientX, y: event.clientY, view, moved: false }
    },
    onPointerMove: (event: PointerEvent<HTMLImageElement>) => {
      const start = drag.current
      if (!start) return
      const [x, y] = [event.clientX - start.x, event.clientY - start.y]
      if (!start.moved && Math.hypot(x, y) < DRAG_MIN_PX) return
      start.moved = true
      if (start.view.scale > 1) change((_, picture, stage) => kept({ scale: start.view.scale, x: start.view.x + x, y: start.view.y + y }, picture, stage))
    },
    onPointerUp: (event: PointerEvent<HTMLImageElement>) => {
      const start = drag.current
      drag.current = null
      if (start && !start.moved) toggle(event)
    },
    onPointerCancel: () => { drag.current = null },
  }
  return { zoomed, toggle, stageRef, imageProps }
}
