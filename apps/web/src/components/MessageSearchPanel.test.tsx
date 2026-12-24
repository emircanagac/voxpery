import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { MessageWithAuthor } from '../api'
import MessageSearchPanel from './MessageSearchPanel'

const reply = {
  id: 'm1',
  channel_id: 'c1',
  content: '> @alice: First message here\n\nSounds good to me',
  created_at: '2026-10-17T10:00:00Z',
  author: { user_id: 'u2', username: 'bob', avatar_url: null },
} as unknown as MessageWithAuthor

describe('MessageSearchPanel', () => {
  it('shows reply results without the raw quote prefix', () => {
    render(<MessageSearchPanel query="good" results={[reply]} scopeLabel="#general" onGoToMessage={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByText(/Sounds good to me/)).toBeInTheDocument()
    expect(screen.getByText(/Reply to @alice/)).toBeInTheDocument()
    expect(screen.queryByText(/> @alice/)).not.toBeInTheDocument()
  })

  it('lists the newest match first and says when there are more than it lists', () => {
    const matches = (count: number) => Array.from({ length: count }, (_, index) => ({ ...reply, id: `m${index}`, content: `match ${index}` })) as MessageWithAuthor[]
    const panel = (count: number) => <MessageSearchPanel query="match" results={matches(count)} scopeLabel="#general" onGoToMessage={vi.fn()} onClose={vi.fn()} />
    const { rerender } = render(panel(101))
    expect(screen.getByText('100+ results')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(100)
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('match 100')
    rerender(panel(100))
    expect(screen.getByText('100 results')).toBeInTheDocument()
  })

  it('says that a search failed instead of that nothing was found', () => {
    const onRetry = vi.fn()
    render(<MessageSearchPanel query="good" results={null} error="Search rate limit exceeded. Please slow down." onRetry={onRetry} scopeLabel="#general" onGoToMessage={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Search rate limit exceeded')
    expect(screen.queryByText('No messages found')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })
})
