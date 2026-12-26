import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import useViewportMenu, { type MenuAnchor } from './useViewportMenu'

function Menu({ anchor }: { anchor: MenuAnchor | null }) {
  const { ref, style } = useViewportMenu(anchor)
  return anchor ? <div ref={ref} style={style} role="menu" /> : null
}

let trigger: HTMLButtonElement
let row: DOMRect
let size: DOMRect

beforeEach(() => {
  vi.stubGlobal('innerWidth', 800)
  vi.stubGlobal('innerHeight', 600)
  trigger = document.createElement('button')
  document.body.append(trigger)
  row = new DOMRect(720, 100, 60, 40)
  size = new DOMRect(0, 0, 264, 260)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this === trigger ? row : size
  })
})

afterEach(() => {
  trigger.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const resize = () => act(() => { window.dispatchEvent(new Event('resize')) })

describe('viewport menu layout', () => {
  it('opens below the source row, flips above, or scrolls without covering it', () => {
    render(<Menu anchor={{ trigger }} />)
    expect(screen.getByRole('menu')).toHaveStyle({ left: '528px', top: '144px', maxHeight: '448px' })
    row = new DOMRect(720, 500, 60, 40)
    resize()
    expect(screen.getByRole('menu')).toHaveStyle({ top: '236px', maxHeight: '488px' })
    row = new DOMRect(720, 280, 60, 40)
    size = new DOMRect(0, 0, 264, 450)
    resize()
    expect(screen.getByRole('menu')).toHaveStyle({ top: '324px', maxHeight: '268px' })
  })

  it('prefers the asked side and edge, and is as wide as its button', () => {
    row = new DOMRect(300, 400, 320, 40)
    const { rerender } = render(<Menu anchor={{ trigger, side: 'above', align: 'end' }} />)
    expect(screen.getByRole('menu')).toHaveStyle({ left: '356px', top: '136px' })
    rerender(<Menu anchor={{ trigger, matchWidth: true }} />)
    expect(screen.getByRole('menu')).toHaveStyle({ left: '300px', minWidth: '320px' })
  })

  it('opens a submenu beside its row, on the other side when there is no room', () => {
    row = new DOMRect(100, 100, 200, 34)
    render(<Menu anchor={{ trigger, side: 'beside' }} />)
    expect(screen.getByRole('menu')).toHaveStyle({ left: '304px', top: '100px' })
    row = new DOMRect(500, 550, 200, 34)
    resize()
    expect(screen.getByRole('menu')).toHaveStyle({ left: '232px', top: '332px' })
  })

  it('opens at the pointer and stays whole inside the window', () => {
    size = new DOMRect(0, 0, 264, 450)
    const { rerender } = render(<Menu anchor={{ trigger, point: { x: 40, y: 60 } }} />)
    expect(screen.getByRole('menu')).toHaveStyle({ left: '40px', top: '60px' })
    rerender(<Menu anchor={{ trigger, point: { x: 780, y: 570 } }} />)
    expect(screen.getByRole('menu')).toHaveStyle({ left: '528px', top: '142px', maxWidth: '784px', maxHeight: '584px' })
    vi.stubGlobal('innerWidth', 320)
    vi.stubGlobal('innerHeight', 280)
    resize()
    expect(screen.getByRole('menu')).toHaveStyle({ left: '48px', top: '8px', maxWidth: '304px', maxHeight: '264px' })
  })

  it('respects the visual viewport when a mobile keyboard changes the usable area', () => {
    const viewport = Object.assign(new EventTarget(), { width: 320, height: 300, offsetLeft: 0, offsetTop: 30 })
    vi.stubGlobal('visualViewport', viewport)
    size = new DOMRect(0, 0, 264, 450)
    const { unmount } = render(<Menu anchor={{ trigger, point: { x: 310, y: 500 } }} />)
    expect(screen.getByRole('menu')).toHaveStyle({ left: '48px', top: '38px', maxHeight: '284px' })
    viewport.height = 240
    act(() => { viewport.dispatchEvent(new Event('resize')) })
    expect(screen.getByRole('menu')).toHaveStyle({ maxHeight: '224px' })
    unmount()
    viewport.dispatchEvent(new Event('scroll'))
  })
})
