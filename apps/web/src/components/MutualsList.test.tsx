import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { mutualsApi } from '../api/userNotes'
import { useAppStore } from '../stores/app'
import { useAuthStore } from '../stores/auth'
import MutualsList from './MutualsList'

vi.mock('../api/userNotes', () => ({ mutualsApi: { get: vi.fn() } }))

const friend = (id: string) => ({ id, username: id, avatar_url: null, status: 'online' })

describe('MutualsList', () => {
  beforeEach(() => {
    useAppStore.setState({
      servers: [{ id: 's1', name: 'Night Owls' }, { id: 's2', name: 'Raiders' }] as never,
      friends: ['ada', 'ben', 'cem', 'dora'].map(friend),
    })
  })

  it('names what the two have in common and counts the rest', async () => {
    vi.mocked(mutualsApi.get).mockResolvedValue({ server_ids: ['s2', 'left'], friend_ids: ['ada', 'ben', 'cem', 'dora'] })
    render(<MutualsList userId="peer" />)
    expect(await screen.findByText('Raiders')).toBeVisible()
    expect(screen.getByText('ada, ben, cem')).toBeVisible()
    expect(screen.getByText('and 1 more')).toBeVisible()
  })

  it('shows nothing when there is nothing, or the server cannot tell', async () => {
    vi.mocked(mutualsApi.get).mockResolvedValueOnce({ server_ids: [], friend_ids: [] }).mockRejectedValueOnce(new Error('404'))
    const { container, rerender } = render(<MutualsList userId="peer" />)
    await waitFor(() => expect(mutualsApi.get).toHaveBeenCalled())
    rerender(<MutualsList userId="other" />)
    await waitFor(() => expect(mutualsApi.get).toHaveBeenCalledWith('other', useAuthStore.getState().token))
    expect(container).toBeEmptyDOMElement()
  })
})
