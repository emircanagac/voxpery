import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { buttonAnchor, pointerAnchor } from '../menuAnchor'
import Menu, { MenuItem, MenuSeparator, Submenu, type MenuAnchor } from './Menu'

const onFirst = vi.fn()

function Host() {
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
  return (
    <div data-testid="scroller">
      <input aria-label="Draft" />
      <button onClick={(event) => setAnchor(anchor ? null : buttonAnchor(event))} onContextMenu={(event) => { event.preventDefault(); setAnchor(pointerAnchor(event)) }}>Open</button>
      <div data-testid="elsewhere" />
      {anchor && (
        <Menu anchor={anchor} label="Actions" onClose={() => setAnchor(null)}>
          <MenuItem onSelect={onFirst}>First</MenuItem>
          <MenuItem staysOpen selected onSelect={() => {}}>Switch</MenuItem>
          <MenuSeparator />
          <Submenu label="More">
            <MenuItem onSelect={() => {}}>Inner</MenuItem>
            <MenuItem onSelect={() => {}}>Other</MenuItem>
          </Submenu>
          <MenuItem danger onSelect={() => {}}>Delete</MenuItem>
        </Menu>
      )}
    </div>
  )
}

const opener = () => screen.getByRole('button', { name: 'Open', hidden: true })
const menu = () => screen.queryByRole('menu', { name: 'Actions' })

describe('Menu', () => {
  it('moves the focus in only when the keyboard opened it', () => {
    render(<Host />)
    screen.getByLabelText('Draft').focus()
    fireEvent.contextMenu(opener(), { button: 2, clientX: 5, clientY: 5 })
    expect(menu()).toBeVisible()
    expect(screen.getByLabelText('Draft')).toHaveFocus()
    // The arrow keys then lead into the open menu.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(menu()).toBeNull()
    expect(opener()).toHaveFocus()

    fireEvent.click(opener(), { detail: 0 })
    // The chosen one of several choices comes first.
    expect(screen.getByRole('menuitemradio', { name: 'Switch' })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    expect(menu()).toBeNull()
  })

  it('closes on a press elsewhere and when its place scrolls, not on other scrolling', () => {
    render(<Host />)
    fireEvent.click(opener(), { detail: 1 })
    fireEvent.scroll(screen.getByTestId('elsewhere'))
    fireEvent.pointerDown(menu()!)
    expect(menu()).toBeVisible()
    fireEvent.scroll(screen.getByTestId('scroller'))
    expect(menu()).toBeNull()

    fireEvent.click(opener(), { detail: 1 })
    fireEvent.pointerDown(document.body)
    expect(menu()).toBeNull()
    // The button itself closes the menu with its own click.
    fireEvent.click(opener(), { detail: 1 })
    fireEvent.pointerDown(opener())
    fireEvent.click(opener(), { detail: 1 })
    expect(menu()).toBeNull()
  })

  it('closes before it runs an action, except for switches', () => {
    render(<Host />)
    fireEvent.click(opener(), { detail: 1 })
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Switch' }), { detail: 1 })
    expect(menu()).toBeVisible()
    fireEvent.click(screen.getByRole('menuitem', { name: 'First' }), { detail: 1 })
    expect(onFirst).toHaveBeenCalledOnce()
    expect(menu()).toBeNull()
  })

  it('opens and leaves a submenu with the arrow keys', () => {
    render(<Host />)
    fireEvent.click(opener(), { detail: 0 })
    const more = screen.getByRole('menuitem', { name: 'More' })
    more.focus()
    fireEvent.keyDown(more, { key: 'ArrowRight' })
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menuitem', { name: 'Inner' })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(screen.getByRole('menuitem', { name: 'Other' })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: 'More' })).toBeNull()
    expect(menu()).toBeVisible()
    expect(more).toHaveFocus()
  })
})
