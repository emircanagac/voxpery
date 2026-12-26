import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Server } from '../../../types'
import ServerInviteBox from './ServerInviteBox'

const { rotateInvite, invites } = vi.hoisted(() => ({ rotateInvite: vi.fn(), invites: vi.fn() }))
vi.mock('../../../api', async (original) => ({ ...await original<object>(), serverApi: { rotateInvite, invites } }))

const server = { id: 'server-1', name: 'Den', invite_code: 'old-code', owner_id: 'owner' } as Server

describe('ServerInviteBox', () => {
  beforeEach(() => {
    rotateInvite.mockReset()
    invites.mockReset().mockResolvedValue({ invite_uses: 0, invites: [] })
  })

  it('asks before resetting, and Escape cancels only the question', async () => {
    const closeSettings = vi.fn()
    window.addEventListener('keydown', closeSettings)
    render(<ServerInviteBox server={server} canReset />)
    fireEvent.click(screen.getByRole('button', { name: 'Reset link' }))
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    fireEvent.keyDown(cancel, { key: 'Escape' })
    expect(closeSettings).not.toHaveBeenCalled()
    expect(rotateInvite).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    window.removeEventListener('keydown', closeSettings)
  })

  it('resets the link once confirmed, and offers it only to those who may', async () => {
    rotateInvite.mockResolvedValue({ ...server, invite_code: 'new-code' })
    const { rerender } = render(<ServerInviteBox server={server} canReset />)
    fireEvent.click(screen.getByRole('button', { name: 'Reset link' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset link' }).at(-1)!)
    await waitFor(() => expect(rotateInvite).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    rerender(<ServerInviteBox server={server} canReset={false} />)
    expect(screen.queryByRole('button', { name: 'Reset link' })).not.toBeInTheDocument()
  })
})
