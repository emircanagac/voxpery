import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import SocialInfoPanel from './SocialInfoPanel'

describe('SocialInfoPanel', () => {
  it('shows friend activity without project links', () => {
    render(<SocialInfoPanel />, { wrapper: MemoryRouter })
    expect(screen.getByRole('heading', { name: 'Friend Activity' })).toBeVisible()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
