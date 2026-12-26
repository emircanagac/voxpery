import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DmChannel, DmMember } from '../api/contracts'
import { usePeopleStore } from '../stores/people'
import SocialInfoPanel from './SocialInfoPanel'

describe('SocialInfoPanel', () => {
  it('shows friend activity without project links', () => {
    render(<SocialInfoPanel />, { wrapper: MemoryRouter })
    expect(screen.getByRole('heading', { name: 'Friend Activity' })).toBeVisible()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  describe('for a group', () => {
    const person = (id: string, status: string): DmMember => ({ id, username: id, avatar_url: null, status })
    const group = (members: DmMember[]): DmChannel => ({
      id: 'g', peer_id: 'g', peer_username: 'Friday raid', peer_status: 'offline', peer_avatar_url: null, last_message_at: null, unread_count: 0, pinned_at: null, is_pinned: false,
      is_group: true, name: 'Friday raid', owner_id: 'nova', members,
    })
    beforeEach(() => usePeopleStore.getState().closeProfile())

    it('lists who is online and offline and follows changes', () => {
      const view = render(<SocialInfoPanel channel={group([person('nova', 'online'), person('luna', 'offline'), person('kai', 'dnd')])} />, { wrapper: MemoryRouter })
      expect(screen.getByRole('heading', { name: 'Friday raid' })).toBeVisible()
      expect(screen.getByText('3 members')).toBeVisible()
      const names = (section: string) => within(screen.getByRole('region', { name: section })).getAllByRole('button').map((button) => button.textContent)
      expect(names('Online — 2')).toEqual(['Kkai', 'NnovaOwner'])
      expect(names('Offline — 1')).toEqual(['Lluna'])

      view.rerender(<SocialInfoPanel channel={group([person('nova', 'online'), person('luna', 'online')])} />)
      expect(names('Online — 2')).toEqual(['Lluna', 'NnovaOwner'])
      expect(screen.queryByRole('region', { name: /Offline/ })).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'luna' }))
      expect(usePeopleStore.getState().profile?.member.user_id).toBe('luna')
    })

    it('adds people while there is room and opens the settings', () => {
      const onGroupDialog = vi.fn()
      const view = render(<SocialInfoPanel channel={group([person('nova', 'online')])} onGroupDialog={onGroupDialog} />, { wrapper: MemoryRouter })
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
      expect(onGroupDialog.mock.calls).toEqual([['add'], ['settings']])
      view.rerender(<SocialInfoPanel channel={group(Array.from({ length: 10 }, (_, index) => person(`p${index}`, 'online')))} />)
      expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
    })
  })
})
