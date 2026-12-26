import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MessageInlineActions from './MessageInlineActions'

function setCompact(compact: boolean) {
  vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
    matches: compact && query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }) as MediaQueryList)
}

const menuLabels = () => within(screen.getByRole('menu', { name: 'Message actions' }))
  .getAllByRole('menuitem').map((item) => item.textContent)

describe('MessageInlineActions', () => {
  afterEach(() => setCompact(false))

  it('keeps react, reply, edit and more on the bar of an own message', () => {
    setCompact(false)
    const onToggleReactionPicker = vi.fn()
    const onReply = vi.fn()
    const onEdit = vi.fn()
    const { container } = render(
      <MessageInlineActions
        messageId="message-1"
        currentUserId="user-1"
        authorUserId="user-1"
        canReact
        onToggleReactionPicker={onToggleReactionPicker}
        canPin
        onPin={vi.fn()}
        onReply={onReply}
        onEdit={onEdit}
        onDelete={vi.fn()}
        onCopyText={vi.fn()}
      />
    )

    const bar = Array.from(container.querySelectorAll('.message-inline-actions > button')).map((button) => button.getAttribute('aria-label'))
    expect(bar).toEqual(['Add reaction', 'Reply', 'Edit', 'More message actions'])
    fireEvent.click(screen.getByRole('button', { name: 'Add reaction' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onToggleReactionPicker).toHaveBeenCalledWith('message-1', expect.any(HTMLButtonElement))
    expect(onReply).toHaveBeenCalledOnce()
    expect(onEdit).toHaveBeenCalledOnce()
  })

  it('is used with the keyboard alone and gives the focus back to its button', () => {
    const onCopyText = vi.fn()
    const outerEscape = vi.fn()
    window.addEventListener('keydown', outerEscape)
    render(<MessageInlineActions messageId="message-1" canPin onPin={vi.fn()} onCopyText={onCopyText} onReport={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: 'More message actions' })
    const item = (name: string) => screen.getByRole('menuitem', { name })
    trigger.focus()
    fireEvent.click(trigger)
    expect(item('Copy text')).toHaveFocus()
    fireEvent.keyDown(item('Copy text'), { key: 'ArrowDown' })
    expect(item('Pin message')).toHaveFocus()
    fireEvent.keyDown(item('Pin message'), { key: 'ArrowUp' })
    fireEvent.keyDown(item('Copy text'), { key: 'ArrowUp' })
    expect(item('Report')).toHaveFocus()

    outerEscape.mockClear()
    fireEvent.keyDown(item('Report'), { key: 'Escape' })
    expect(outerEscape).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger).toHaveFocus()

    fireEvent.click(trigger)
    fireEvent.keyDown(item('Copy text'), { key: 'Tab' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger).toHaveFocus()

    fireEvent.click(trigger)
    fireEvent.click(item('Copy text'))
    expect(onCopyText).toHaveBeenCalledOnce()
    expect(trigger).toHaveFocus()
    window.removeEventListener('keydown', outerEscape)
  })

  it('leaves the focus alone when the mouse opens it', () => {
    render(<MessageInlineActions messageId="message-1" onCopyText={vi.fn()} onReport={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: 'More message actions' })
    trigger.focus()
    fireEvent.click(trigger, { detail: 1 })
    expect(trigger).toHaveFocus()
    // The arrow still enters the menu.
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(screen.getByRole('menuitem', { name: 'Copy text' })).toHaveFocus()
  })

  it('moves pin, report and delete into the menu in the agreed order, delete last in red', () => {
    setCompact(false)
    const onDelete = vi.fn()
    render(
      <MessageInlineActions
        messageId="message-2"
        currentUserId="user-1"
        authorUserId="user-2"
        canModerate
        canReact
        onToggleReactionPicker={vi.fn()}
        canPin
        onPin={vi.fn()}
        onReply={vi.fn()}
        onReport={vi.fn()}
        onEdit={vi.fn()}
        onDelete={onDelete}
        onCopyText={vi.fn()}
        onCopyLink={vi.fn()}
        onMarkUnread={vi.fn()}
      />
    )

    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pin' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Report' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More message actions' }))
    expect(menuLabels()).toEqual(['Copy text', 'Copy message link', 'Pin message', 'Mark unread', 'Report', 'Delete message…'])
    const remove = screen.getByRole('menuitem', { name: 'Delete message…' })
    expect(remove).toHaveClass('danger')
    fireEvent.click(remove)
    expect(onDelete).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu', { name: 'Message actions' })).toBeNull()
  })

  it('keeps the toolbar visible while its reaction picker is open', () => {
    const { container } = render(
      <MessageInlineActions
        messageId="message-3"
        currentUserId="user-1"
        authorUserId="user-2"
        canReact
        onToggleReactionPicker={vi.fn()}
        reactionPickerOpen
      />
    )

    expect(container.querySelector('.message-inline-actions')?.classList.contains('is-visible')).toBe(true)
  })

  it('puts react, reply and edit first in the phone menu, where the bar is hidden', () => {
    setCompact(true)
    const onReply = vi.fn()
    render(
      <MessageInlineActions
        messageId="message-4"
        currentUserId="user-1"
        authorUserId="user-1"
        canReact
        onToggleReactionPicker={vi.fn()}
        onReply={onReply}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onCopyText={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'More message actions' }))
    const menu = screen.getByRole('menu', { name: 'Message actions' })
    expect(menu.parentElement).toBe(document.body)
    expect(menu.style.visibility).not.toBe('hidden')
    expect(menuLabels()).toEqual(['Add reaction', 'Reply', 'Edit', 'Copy text', 'Delete message…'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reply' }))
    expect(onReply).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu', { name: 'Message actions' })).toBeNull()
  })
})
