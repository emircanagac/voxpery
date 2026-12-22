import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import InviteRotateControl from './InviteRotateControl'

const rotateInvite = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({ serverApi: { rotateInvite } }))

describe('InviteRotateControl', () => {
  beforeEach(() => rotateInvite.mockReset())

  it('cancels only the question on Escape and gives the focus back', () => {
    const closeSettings = vi.fn()
    window.addEventListener('keydown', closeSettings)
    render(<InviteRotateControl serverId="server-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Reset invite link' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' })
    expect(closeSettings).not.toHaveBeenCalled()
    expect(rotateInvite).not.toHaveBeenCalled()
    const trigger = screen.getByRole('button', { name: 'Reset invite link' })
    expect(trigger).toHaveFocus()
    // With nothing to cancel, Escape reaches the settings window again.
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(closeSettings).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', closeSettings)
  })

  it('returns the focus after the link was reset', async () => {
    rotateInvite.mockResolvedValue({ id: 'server-1', invite_code: 'new-code' })
    render(<InviteRotateControl serverId="server-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Reset invite link' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset link' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reset invite link' })).toHaveFocus())
    expect(rotateInvite).toHaveBeenCalledTimes(1)
  })
})
