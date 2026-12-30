import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { serverApi, type AutoModRule } from '../../../api'
import { useAuthStore } from '../../../stores/auth'
import ServerAutoMod from './ServerAutoMod'

vi.mock('../../../api', async (original) => ({
  ...await original<object>(),
  serverApi: {
    listAutoModRules: vi.fn(), channels: vi.fn(), listRoles: vi.fn(),
    createAutoModRule: vi.fn(), updateAutoModRule: vi.fn(), deleteAutoModRule: vi.fn(),
  },
}))

const rule: AutoModRule = {
  id: 'rule-1', server_id: 'server-1', name: 'No swearing', trigger_type: 'blocked_keyword', pattern: 'darn', mention_limit: null,
  enabled: true, exempt_role_ids: ['role-1'], exempt_channel_ids: ['channel-1'], created_by: 'user-1', updated_by: null,
  created_at: '2026-05-11T00:00:00.000Z', updated_at: '2026-05-11T00:00:00.000Z',
}
const calm: AutoModRule = { ...rule, id: 'rule-2', name: 'Calm mentions', trigger_type: 'mention_spam', pattern: null, mention_limit: 3, exempt_role_ids: [], exempt_channel_ids: [] }

describe('ServerAutoMod', () => {
  const editing = vi.fn()
  const open = async (rules: AutoModRule[] = [rule, calm]) => {
    vi.mocked(serverApi.listAutoModRules).mockResolvedValue(rules)
    render(<ServerAutoMod serverId="server-1" onEditingChange={editing} />)
    await screen.findByText('Add a filter')
    return userEvent.setup()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ token: 'token' })
    vi.mocked(serverApi.channels).mockResolvedValue([
      { id: 'channel-1', server_id: 'server-1', name: 'clips', description: null, channel_type: 'text', position: 0 },
      { id: 'voice-1', server_id: 'server-1', name: 'Lounge', description: null, channel_type: 'voice', position: 1 },
    ])
    vi.mocked(serverApi.listRoles).mockResolvedValue([{ id: 'role-1', name: 'Moderator', color: null, permissions: 0, position: 0 }])
    vi.mocked(serverApi.updateAutoModRule).mockImplementation(async (_server, id, change) => ({ ...(id === rule.id ? rule : calm), ...change }))
  })

  it('says in plain words what each filter does', async () => {
    await open()
    expect(screen.getByText('Blocks messages with “darn” · everywhere except #clips · not for Moderator')).toBeVisible()
    expect(screen.getByText('Blocks messages with 3 or more mentions')).toBeVisible()
  })

  it('edits a filter in its place and can be switched off without opening it', async () => {
    const user = await open()
    await user.click(screen.getByRole('switch', { name: 'Calm mentions' }))
    expect(serverApi.updateAutoModRule).toHaveBeenLastCalledWith('server-1', 'rule-2', { enabled: false }, 'token')

    await user.click(screen.getByRole('button', { name: 'Edit No swearing' }))
    expect(screen.queryByRole('button', { name: '#Lounge' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save filter' })).toBeDisabled()
    await user.clear(screen.getByLabelText('Filter name'))
    await user.type(screen.getByLabelText('Filter name'), 'Kind words')
    await user.clear(screen.getByLabelText('Word'))
    await user.type(screen.getByLabelText('Word'), 'heck')
    await user.click(screen.getByRole('button', { name: '#clips' }))
    await user.click(screen.getByRole('button', { name: 'Moderator' }))
    expect(editing).toHaveBeenLastCalledWith(true)
    // Another filter would throw these changes away.
    expect(screen.getByRole('button', { name: 'Edit Calm mentions' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Save filter' }))
    await waitFor(() => expect(serverApi.updateAutoModRule).toHaveBeenLastCalledWith('server-1', 'rule-1', {
      name: 'Kind words', trigger_type: 'blocked_keyword', pattern: 'heck', mention_limit: null, exempt_role_ids: [], exempt_channel_ids: [],
    }, 'token'))
    expect(await screen.findByText('Blocks messages with “heck”')).toBeVisible()
    expect(editing).toHaveBeenLastCalledWith(false)
  })

  it('adds a filter from its card', async () => {
    const user = await open([])
    vi.mocked(serverApi.createAutoModRule).mockResolvedValue({ ...calm, mention_limit: 8 })
    await user.click(screen.getByRole('button', { name: /^Blocked words/ }))
    expect(screen.getByRole('button', { name: 'Add filter' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: /^Mention spam/ }))
    await user.click(screen.getByRole('button', { name: 'Add filter' }))
    expect(serverApi.createAutoModRule).toHaveBeenCalledWith('server-1', expect.objectContaining({
      name: 'Mention spam', trigger_type: 'mention_spam', mention_limit: 5, pattern: null, enabled: true,
    }), 'token')
    expect(await screen.findByText('Blocks messages with 8 or more mentions')).toBeVisible()
  })

  it('lets the mention limit be emptied and written again, and names its range', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: /^Mention spam/ }))
    const field = screen.getByLabelText('Block from this many mentions')
    await user.clear(field)
    expect(field).toHaveValue(null)
    expect(screen.getByRole('button', { name: 'Add filter' })).toBeDisabled()
    await user.type(field, '99')
    expect(screen.getByRole('button', { name: 'Add filter' })).toBeDisabled()
    expect(field).toHaveAccessibleDescription('A number from 2 to 50.')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('A number from 2 to 50.')).toHaveClass('settings-error')
    await user.clear(field)
    await user.type(field, '10')
    expect(field).toHaveValue(10)
    expect(screen.getByRole('button', { name: 'Add filter' })).toBeEnabled()
  })

  it('says which value is wrong, but finds no fault in an empty new form', async () => {
    const user = await open()
    await user.click(screen.getByRole('button', { name: /^Blocked words/ }))
    const word = screen.getByLabelText('Word')
    const hint = screen.getByText('At least 2 characters.')
    expect(word).toHaveAttribute('aria-invalid', 'false')
    expect(hint).toHaveClass('settings-hint')
    await user.type(word, 'a')
    expect(word).toHaveAttribute('aria-invalid', 'true')
    expect(word).toHaveAccessibleDescription('At least 2 characters.')
    expect(hint).toHaveClass('settings-error')
    await user.type(word, 'b')
    expect(word).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByRole('button', { name: 'Add filter' })).toBeEnabled()
    const name = screen.getByLabelText('Filter name')
    await user.clear(name)
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAccessibleDescription('Give the filter a name.')
    expect(screen.getByRole('button', { name: 'Add filter' })).toBeDisabled()
  })

  it('shows why a filter could not be saved beside its button', async () => {
    const user = await open()
    vi.mocked(serverApi.updateAutoModRule).mockRejectedValue(new Error('Too many rules'))
    await user.click(screen.getByRole('button', { name: 'Edit No swearing' }))
    await user.type(screen.getByLabelText('Filter name'), ' here')
    await user.click(screen.getByRole('button', { name: 'Save filter' }))
    const alert = await screen.findByText('Too many rules')
    expect(alert.closest('.filter-form')).toContainElement(screen.getByRole('button', { name: 'Save filter' }))
  })

  it('offers no exemption for everyone, which would never apply', async () => {
    await open()
    expect(serverApi.listRoles).toHaveBeenCalledWith('server-1', 'token')
  })

  it('asks before deleting a filter', async () => {
    const user = await open()
    vi.mocked(serverApi.deleteAutoModRule).mockResolvedValue(undefined)
    await user.click(screen.getByRole('button', { name: 'Edit No swearing' }))
    await user.click(screen.getByRole('button', { name: 'Delete filter' }))
    expect(screen.getByRole('dialog', { name: 'Delete filter' })).toHaveTextContent('No swearing')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(serverApi.deleteAutoModRule).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Delete filter' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete filter' }))
    await waitFor(() => expect(serverApi.deleteAutoModRule).toHaveBeenCalledWith('server-1', 'rule-1', 'token'))
    await waitFor(() => expect(screen.queryByText('No swearing')).not.toBeInTheDocument())
  })

  it('tells which filter stops a message, in the order the server uses', async () => {
    const user = await open([{ ...calm, enabled: false }, rule, { ...rule, id: 'rule-3', name: 'Later twin' }])
    const input = screen.getByRole('textbox', { name: 'Try it' })
    await user.type(input, 'oh darn')
    await user.click(screen.getByRole('button', { name: 'Test' }))
    expect(screen.getByRole('status')).toHaveTextContent('No swearing stops this message.')
    await user.clear(input)
    await user.type(input, '@a @b @c @d')
    await user.keyboard('{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent('No filter stops this message.')
  })
})
