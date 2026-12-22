import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AvatarImage from './AvatarImage'

const GIF = '/api/images/users/u1/avatar?v=abc-gif'
const PHOTO = '/api/images/users/u1/avatar?v=abc'
const src = (container: HTMLElement) => container.querySelector('img')!.getAttribute('src')!
const hover = (element: Element, pointerType: string) => {
  // jsdom has no PointerEvent fields, so the type is set by hand.
  const event = new Event('pointerenter')
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  act(() => { element.dispatchEvent(event) })
}

describe('AvatarImage', () => {
  beforeEach(() => { vi.spyOn(document, 'hasFocus').mockReturnValue(true) })
  afterEach(() => { vi.restoreAllMocks() })

  it('shows the first frame of a GIF until it should play', () => {
    const { container, rerender } = render(<AvatarImage url={GIF} />)
    expect(src(container)).toMatch(/v=abc-gif&still=1$/)
    rerender(<AvatarImage url={GIF} playing />)
    expect(src(container)).toMatch(/v=abc-gif$/)
  })

  it('never asks for a first frame of an ordinary photo', () => {
    const { container } = render(<AvatarImage url={PHOTO} />)
    expect(src(container)).toMatch(/v=abc$/)
  })

  it('plays while the mouse is over the row, not on touch', () => {
    const { container } = render(<div className="row"><AvatarImage url={GIF} playOnHoverOf=".row" /></div>)
    const row = container.querySelector('.row')!
    hover(row, 'touch')
    expect(src(container)).toContain('still=1')
    hover(row, 'mouse')
    expect(src(container)).not.toContain('still=1')
    act(() => { row.dispatchEvent(new Event('pointerleave')) })
    expect(src(container)).toContain('still=1')
  })

  it('stops when the window goes to the background', () => {
    const { container } = render(<AvatarImage url={GIF} playing />)
    vi.mocked(document.hasFocus).mockReturnValue(false)
    fireEvent.blur(window)
    expect(src(container)).toContain('still=1')
    vi.mocked(document.hasFocus).mockReturnValue(true)
    fireEvent.focus(window)
    expect(src(container)).not.toContain('still=1')
  })

  it('stays still when the system asks for less motion', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true, addEventListener: () => {}, removeEventListener: () => {},
    } as unknown as MediaQueryList)
    const { container } = render(<AvatarImage url={GIF} playing />)
    expect(src(container)).toContain('still=1')
  })
})
