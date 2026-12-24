import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import QuickSwitcher, { type QuickSwitcherItem } from './QuickSwitcher'

const items: QuickSwitcherItem[] = [
  { id: 'channel', kind: 'channel', label: 'general', searchText: 'general Guild' },
  { id: 'server', kind: 'server', label: 'Guild', searchText: 'Guild' },
  { id: 'dm', kind: 'dm', label: 'Friend', searchText: 'Friend', person: { avatarUrl: null, status: 'online' } },
]

describe('QuickSwitcher groups', () => {
  beforeEach(() => {
    HTMLElement.prototype.scrollIntoView = vi.fn()
  })

  it('groups people, servers and channels in the displayed keyboard order', () => {
    const onSelect = vi.fn()
    render(<QuickSwitcher items={items} onClose={vi.fn()} onSelect={onSelect} />)
    expect(screen.getAllByRole('heading').map(el => el.textContent)).toEqual(['People', 'Servers', 'Channels'])
    const input = screen.getByRole('textbox')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith(items[1])
  })

  it('lists voice channels with the channels and selects them like any channel', () => {
    const onSelect = vi.fn()
    const voice: QuickSwitcherItem = { id: 'voice', kind: 'channel', channelType: 'voice', label: 'Lounge', searchText: 'Lounge Guild voice' }
    render(<QuickSwitcher items={[...items, voice]} onClose={vi.fn()} onSelect={onSelect} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'lounge' } })
    const region = screen.getByRole('region', { name: 'Channels' })
    expect(region).toHaveTextContent('Lounge')
    expect(region).toHaveTextContent('Voice')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith(voice)
  })

  it('finds Turkish names whether or not the query uses Turkish letters or capitals', () => {
    const turkish: QuickSwitcherItem = { id: 'tr', kind: 'channel', label: 'kurtlar-sofrası', searchText: 'kurtlar-sofrası Guild' }
    render(<QuickSwitcher items={[...items, turkish]} onClose={vi.fn()} onSelect={vi.fn()} />)
    for (const query of ['sofrasi', 'SOFRASI', 'sofrası', 'KURTLAR-SOFRASİ']) {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: query } })
      expect(screen.getByRole('region', { name: 'Channels' }), query).toHaveTextContent('kurtlar-sofrası')
    }
  })

  it('keeps the other groups discoverable with many direct messages', () => {
    const dms = Array.from({ length: 20 }, (_, index) => ({ ...items[2], id: `dm-${index}` }))
    render(<QuickSwitcher items={[...dms, ...items.slice(0, 2)]} onClose={vi.fn()} onSelect={vi.fn()} />)
    expect(screen.getByRole('region', { name: 'Servers' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Channels' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'People' }).querySelectorAll('button')).toHaveLength(6)
  })

  it('does not let many matches in one group push the others out', () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ ...items[2], id: `dm-${index}`, label: `Gu ${index}`, searchText: `Gu ${index}` }))
    render(<QuickSwitcher items={[...many, ...items.slice(0, 2)]} onClose={vi.fn()} onSelect={vi.fn()} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'gu' } })
    expect(screen.getByRole('region', { name: 'Servers' })).toHaveTextContent('Guild')
    expect(screen.getByRole('region', { name: 'Channels' })).toHaveTextContent('general')
    expect(screen.getByRole('region', { name: 'People' }).querySelectorAll('button')).toHaveLength(16)
  })

  it('shows photos, or first letters, with the status of people and the picture of a server', () => {
    const { baseElement } = render(<QuickSwitcher onClose={vi.fn()} onSelect={vi.fn()} items={[
      { ...items[2], person: { avatarUrl: 'data:image/png;base64,AA', status: 'dnd' } },
      { id: 'friend', kind: 'friend', label: 'katre', searchText: 'katre', person: { avatarUrl: null, status: 'invisible' } },
      { id: 'group', kind: 'dm', label: 'Raid team', searchText: 'Raid team' },
      { ...items[1], server: { id: 's1', name: 'Kalabalık Oyuncular', icon_url: undefined } },
    ]} />)
    const rows = [...baseElement.querySelectorAll('.quick-switcher-item')]
    expect(rows[0].querySelector('.avatar-status-dnd img')).toHaveAttribute('src', 'data:image/png;base64,AA')
    expect(rows[1].querySelector('.avatar-status-offline')).toHaveTextContent('K')
    expect(rows[1]).toHaveTextContent('Friend')
    expect(rows[2].querySelector('[class*="avatar-status"]')).toBeNull()
    expect(rows[2]).toHaveTextContent('Group')
    expect(rows[3].querySelector('.server-letters')).toHaveTextContent('KO')
  })

  it('hides empty groups, resets selection after filtering and reports no matches', () => {
    const onSelect = vi.fn()
    render(<QuickSwitcher items={items} onClose={vi.fn()} onSelect={onSelect} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'general' } })
    expect(screen.getAllByRole('heading').map(el => el.textContent)).toEqual(['Channels'])
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith(items[0])
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'missing' } })
    expect(screen.getByText(/No matches/)).toBeInTheDocument()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
  })

  it('does not select a result when Enter is used on the close button', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(<QuickSwitcher items={items} onClose={onClose} onSelect={onSelect} />)
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close quick switcher' }), { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close quick switcher' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('does not scroll on pointer selection but keeps keyboard and filtered selections visible', () => {
    render(<QuickSwitcher items={items} onClose={vi.fn()} onSelect={vi.fn()} />)
    const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView)
    fireEvent.mouseEnter(screen.getByRole('region', { name: 'Servers' }).querySelector('button')!)
    expect(scroll).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowDown' })
    expect(scroll).toHaveBeenCalledOnce()
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest' })
    fireEvent.mouseEnter(screen.getByRole('region', { name: 'People' }).querySelector('button')!)
    expect(scroll).toHaveBeenCalledOnce()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'general' } })
    expect(scroll).toHaveBeenCalledTimes(2)
  })
})
