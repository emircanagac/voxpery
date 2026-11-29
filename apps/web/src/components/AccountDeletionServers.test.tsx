import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import AccountDeletionServers from './AccountDeletionServers'

describe('AccountDeletionServers', () => {
  afterEach(() => vi.restoreAllMocks())

  it('names each owned server and who takes it over', async () => {
    vi.spyOn(api.authApi, 'accountDeletionPreview').mockResolvedValue({
      owned_servers: [
        { id: 's1', name: 'LINUX', successor: { id: 'u2', username: 'thesadson' } },
        { id: 's2', name: 'Solo', successor: null },
      ],
    })
    render(<AccountDeletionServers />)
    const list = await screen.findByRole('region', { name: 'Servers you own' })
    expect(list).toHaveTextContent('LINUX passes to thesadson, its highest-ranked member.')
    expect(list).toHaveTextContent('Solo has no other members and is left without an owner.')
  })

  it('shows nothing when the account owns no server', async () => {
    const preview = vi.spyOn(api.authApi, 'accountDeletionPreview').mockResolvedValue({ owned_servers: [] })
    const { container } = render(<AccountDeletionServers />)
    await vi.waitFor(() => expect(preview).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('falls back to the general rule when the preview cannot load', async () => {
    vi.spyOn(api.authApi, 'accountDeletionPreview').mockRejectedValue(new Error('offline'))
    render(<AccountDeletionServers />)
    expect(await screen.findByText('Servers you own pass to their highest-ranked remaining member.')).toBeVisible()
  })
})
