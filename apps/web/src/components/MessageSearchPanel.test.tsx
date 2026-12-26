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
    expect(screen.getByRole('listitem')).toHaveTextContent('Sounds good to me')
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

  it('marks the searched word as text, never as HTML, and opens a result with the whole row', () => {
    const onGoToMessage = vi.fn()
    const message = { ...reply, content: 'IŞIK <img src=x onerror=alert(1)> ışık', attachments: [{ url: '/a.png', name: 'a.png' }] } as unknown as MessageWithAuthor
    const { container } = render(<MessageSearchPanel query="ışık" results={[message]} scopeLabel="#general" onGoToMessage={onGoToMessage} onClose={vi.fn()} />)
    expect([...container.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['IŞIK', 'ışık'])
    expect(container.querySelector('img')).toBeNull()
    const row = screen.getByRole('button', { name: /bob/ })
    expect(row).toHaveTextContent('<img src=x onerror=alert(1)>')
    expect(row).toHaveTextContent('1 file')
    fireEvent.click(row)
    expect(onGoToMessage).toHaveBeenCalledWith(message)
  })

  it('names the channel of a result of the whole server and changes scope, time, person and files', () => {
    const onChange = vi.fn()
    const onDaysChange = vi.fn()
    const onQueryChange = vi.fn()
    const panel = (query: string, wholeServer: boolean) => (
      <MessageSearchPanel
        query={query}
        results={[reply]}
        scopeLabel="Campfire Crew"
        people={['mira']}
        options={{ days: 7, onDaysChange, scope: { channelLabel: '#general', wholeServer, onChange, labelOf: (id) => id === 'c1' ? '#clips' : undefined } }}
        onQueryChange={onQueryChange}
        onGoToMessage={vi.fn()}
        onClose={vi.fn()}
      />
    )
    const { rerender } = render(panel('good', false))
    expect(screen.queryByText('#clips')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Whole server' }))
    expect(onChange).toHaveBeenCalledWith(true)
    rerender(panel('good', true))
    expect(screen.getByText('#clips')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Any time' }))
    expect(onDaysChange).toHaveBeenCalledWith(null)
    fireEvent.click(screen.getByRole('button', { name: 'From anyone' }))
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(['Anyone', 'bob', 'mira'])
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'mira' }))
    expect(onQueryChange).toHaveBeenLastCalledWith('good from:mira')
    fireEvent.click(screen.getByRole('button', { name: 'With a file' }))
    expect(onQueryChange).toHaveBeenLastCalledWith('good has:attachment')
    rerender(panel('good from:mira has:attachment', true))
    expect(screen.getByRole('button', { name: 'From mira' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'With a file' }))
    expect(onQueryChange).toHaveBeenLastCalledWith('good from:mira')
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
