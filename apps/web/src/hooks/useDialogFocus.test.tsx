import { useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDialogFocus } from './useDialogFocus'

function Dialog({ name, withMenu, fallback }: { name: string; withMenu?: boolean; fallback?: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null)
  useDialogFocus(ref, true, fallback)
  return createPortal(<div className="modal-overlay">
    <div ref={ref} role="dialog" aria-label={name} tabIndex={-1}>
      <button>{name} first</button>
      <button disabled>Disabled</button>
      <button>{name} last</button>
    </div>
    {withMenu && createPortal(<div data-menu-layer><button>Device option</button></div>, document.body)}
  </div>, document.body)
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
})
afterEach(() => vi.restoreAllMocks())

describe('dialog focus', () => {
  it('contains Tab and programmatic focus, makes the background inert, and restores focus', () => {
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    const view = render(<Dialog name="Settings" />)
    expect(screen.getByText('Settings first')).toHaveFocus()
    expect(trigger).toHaveAttribute('inert')
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(screen.getByText('Settings last')).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(screen.getByText('Settings first')).toHaveFocus()
    trigger.focus()
    expect(screen.getByText('Settings first')).toHaveFocus()
    view.unmount()
    expect(trigger).not.toHaveAttribute('inert')
    expect(trigger).toHaveFocus()
    trigger.remove()
  })

  it('limits focus to the nested dialog and returns to the parent trigger', () => {
    const view = render(<><Dialog name="Settings" /></>)
    screen.getByText('Settings last').focus()
    view.rerender(<><Dialog name="Settings" /><Dialog name="Password" /></>)
    expect(screen.getByText('Password first')).toHaveFocus()
    expect(screen.getByRole('dialog', { name: 'Settings', hidden: true }).closest('.modal-overlay')).toHaveAttribute('inert')
    view.rerender(<><Dialog name="Settings" /></>)
    expect(screen.getByText('Settings last')).toHaveFocus()
    expect(screen.getByRole('dialog', { name: 'Settings' }).closest('.modal-overlay')).not.toHaveAttribute('inert')
  })

  it('preserves existing inert state and releases it correctly when all nested dialogs unmount', () => {
    const locked = document.createElement('div')
    locked.setAttribute('inert', '')
    const background = document.createElement('div')
    document.body.append(locked, background)
    const view = render(<><Dialog name="Settings" /><Dialog name="Delete" /></>)
    view.unmount()
    expect(locked).toHaveAttribute('inert')
    expect(background).not.toHaveAttribute('inert')
    locked.remove()
    background.remove()
  })

  it('keeps a menu of the dialog interactive and includes it in the Tab cycle', () => {
    render(<Dialog name="Voice" withMenu />)
    const option = screen.getByText('Device option')
    expect(option.closest('[inert]')).toBeNull()
    option.focus()
    expect(option).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(screen.getByText('Voice first')).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(option).toHaveFocus()
  })

  it('returns to a logical entry point when the original profile-dialog trigger was removed', () => {
    const entry = document.createElement('button')
    const transient = document.createElement('button')
    document.body.append(entry, transient)
    transient.focus()
    const view = render(<Dialog name="Settings" fallback={{ current: entry }} />)
    transient.remove()
    view.unmount()
    expect(entry).not.toHaveAttribute('inert')
    expect(entry).toHaveFocus()
    entry.remove()
  })

  function RuleList({ rules, saving = false, resetting }: { rules: string[]; saving?: boolean; resetting?: boolean }) {
    const ref = useRef<HTMLDivElement>(null)
    useDialogFocus(ref, true)
    return <div ref={ref} role="dialog" tabIndex={-1}>
      <button>Close</button>
      <ul>{rules.map((rule) => <li key={rule}><p>{rule}</p><button>Edit {rule}</button><button>Delete {rule}</button></li>)}</ul>
      <section>{resetting ? <div><button>Cancel reset</button></div> : <button>Reset link</button>}</section>
      <button disabled={saving}>Save</button>
    </div>
  }

  it('moves to the neighbour when the row with the focus is removed', async () => {
    const view = render(<RuleList rules={['a', 'b', 'c']} />)
    screen.getByText('Delete b').focus()
    view.rerender(<RuleList rules={['a', 'c']} />)
    await waitFor(() => expect(screen.getByText('Edit c')).toHaveFocus())
    screen.getByText('Delete c').focus()
    view.rerender(<RuleList rules={['a']} />)
    await waitFor(() => expect(screen.getByText('Delete a')).toHaveFocus())
    view.rerender(<RuleList rules={[]} />)
    await waitFor(() => expect(screen.getByText('Reset link')).toHaveFocus())
    view.rerender(<RuleList rules={[]} resetting />)
    await waitFor(() => expect(screen.getByText('Cancel reset')).toHaveFocus())
  })

  it('returns to a button that was disabled while it worked, unless the focus moved on', async () => {
    const view = render(<RuleList rules={[]} />)
    const save = screen.getByText('Save')
    save.focus()
    // Browsers drop the focus of a control that becomes disabled; jsdom does not.
    save.blur()
    view.rerender(<RuleList rules={[]} saving />)
    expect(document.body).toHaveFocus()
    view.rerender(<RuleList rules={[]} />)
    await waitFor(() => expect(save).toHaveFocus())
    view.rerender(<RuleList rules={[]} saving />)
    screen.getByText('Close').focus()
    view.rerender(<RuleList rules={[]} />)
    await Promise.resolve()
    expect(screen.getByText('Close')).toHaveFocus()
  })

  it('passes an Escape that reached no dialog on to the top one', () => {
    const { rerender } = render(<Dialog name="Settings" />)
    rerender(<><Dialog name="Settings" /><Dialog name="Question" /></>)
    const pressed: string[] = []
    for (const name of ['Settings', 'Question']) screen.getByRole('dialog', { name, hidden: true }).addEventListener('keydown', () => pressed.push(name))
    const outside = vi.fn()
    document.addEventListener('keydown', outside)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    document.removeEventListener('keydown', outside)
    expect(pressed).toEqual(['Question'])
    expect(outside).toHaveBeenCalledTimes(1)
  })

  it('goes to the page content when the opener is gone', () => {
    const content = document.createElement('main')
    content.id = 'app-content'
    const trigger = document.createElement('button')
    content.append(trigger)
    document.body.append(content)
    trigger.focus()
    const view = render(<Dialog name="Delete message" />)
    trigger.remove()
    view.unmount()
    expect(content).toHaveFocus()
    content.blur()
    expect(content).not.toHaveAttribute('tabindex')
    content.remove()
  })
})
