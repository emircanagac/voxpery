import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerRole } from '../api'
import { PERM_BAN_MEMBERS, PERM_KICK_MEMBERS, PERM_MANAGE_CHANNELS, PERM_MANAGE_MESSAGES, PERM_MANAGE_SERVER, PERM_MOVE_MEMBERS } from '../pages/appLayoutModel'
import { useAppStore } from '../stores/app'
import ManageRolesDialog from './ManageRolesDialog'

const api = vi.hoisted(() => ({ listRoles: vi.fn(), listMemberRoles: vi.fn(), updateMemberRoles: vi.fn() }))
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return { ...actual, serverApi: { ...actual.serverApi, ...api } }
})

const role = (id: string, position: number, permissions: number, color: string | null): ServerRole => ({ id, name: id, position, permissions, color })
const ROLES = [
  role('Admin', 0, PERM_MANAGE_SERVER, null),
  role('Moderator', 1, PERM_KICK_MEMBERS | PERM_BAN_MEMBERS | PERM_MANAGE_MESSAGES | PERM_MANAGE_CHANNELS, '#8b7bf0'),
  role('Mover', 2, PERM_MOVE_MEMBERS | PERM_KICK_MEMBERS, '#6ea8ff'),
  role('Regular', 3, 0, '#f0b35f'),
]
const onSaved = vi.fn(async () => {})
const onClose = vi.fn()
const open = () => render(<ManageRolesDialog serverId="s1" userId="u1" username="deniz" onSaved={onSaved} onClose={onClose} />)

describe('ManageRolesDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listRoles.mockResolvedValue(ROLES)
    api.listMemberRoles.mockResolvedValue(['Regular'])
    api.updateMemberRoles.mockResolvedValue({})
  })

  it('says what each role can do and saves the switched ones', async () => {
    const user = userEvent.setup()
    open()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(await screen.findByRole('switch', { name: 'Regular' })).toBeChecked()
    for (const text of ['Can do everything in this server', 'Can kick members, ban members and 2 more', 'Can kick members and move members', 'No extra permissions', '1 of 4']) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    await user.click(screen.getByRole('switch', { name: 'Mover' }))
    await user.click(screen.getByRole('switch', { name: 'Regular' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.updateMemberRoles).toHaveBeenCalledWith('s1', 'u1', ['Mover'], null)
    expect(onSaved).toHaveBeenCalled()
  })

  it('shows the name in the color it will get: the highest chosen role that has one', async () => {
    const user = userEvent.setup()
    open()
    await screen.findByRole('switch', { name: 'Regular' })
    const name = screen.getByText('deniz')
    expect(name).toHaveStyle({ color: '#f0b35f' })
    expect(screen.queryByText(/name will/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: 'Moderator' }))
    expect(name).toHaveStyle({ color: '#8b7bf0' })
    expect(screen.getByText('deniz\'s name will show in the color of Moderator.')).toBeInTheDocument()
    // A higher role without a color changes nothing.
    await user.click(screen.getByRole('switch', { name: 'Admin' }))
    expect(name).toHaveStyle({ color: '#8b7bf0' })

    await user.click(screen.getByRole('switch', { name: 'Moderator' }))
    await user.click(screen.getByRole('switch', { name: 'Regular' }))
    expect(name.style.color).toBe('')
    expect(screen.getByText('deniz\'s name will have no role color.')).toBeInTheDocument()
  })

  it('keeps the choices when saving fails and says why', async () => {
    api.updateMemberRoles.mockRejectedValueOnce(new Error('Member not found'))
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('switch', { name: 'Mover' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Member not found')
    expect(screen.getByRole('switch', { name: 'Mover' })).toBeChecked()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('names a role that was deleted meanwhile, takes it off the list and keeps the other choices', async () => {
    api.updateMemberRoles.mockRejectedValueOnce(new Error('One of these roles no longer exists. Check the roles and save again.'))
    const user = userEvent.setup()
    open()
    await user.click(await screen.findByRole('switch', { name: 'Mover' }))
    await user.click(screen.getByRole('switch', { name: 'Admin' }))
    api.listRoles.mockResolvedValue(ROLES.filter((item) => item.id !== 'Mover'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No longer in this server: Mover. Check the other roles and save again.')
    expect(screen.queryByRole('switch', { name: 'Mover' })).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Admin' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Regular' })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.updateMemberRoles.mock.lastCall?.[2].toSorted()).toEqual(['Admin', 'Regular'])
  })

  it('loads the roles again after a failure', async () => {
    api.listRoles.mockRejectedValueOnce(new Error('offline'))
    const user = userEvent.setup()
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the roles.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('switch', { name: 'Regular' })).toBeInTheDocument()
  })

  it('leads to the roles of the server when there are none yet', async () => {
    api.listRoles.mockResolvedValue([])
    const user = userEvent.setup()
    open()
    expect(await screen.findByText('No roles in this server yet')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create role' }))
    expect(useAppStore.getState()).toMatchObject({ openServerSettingsForServerId: 's1', openServerSettingsForServerTab: 'roles' })
    expect(onClose).toHaveBeenCalled()
  })
})
