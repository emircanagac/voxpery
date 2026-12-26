import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MESSAGE_TEXT_SIZE_STORAGE_KEY } from '../messageTextSize'
import MessageTextSizeSetting from './MessageTextSizeSetting'

describe('MessageTextSizeSetting', () => {
  afterEach(() => {
    localStorage.clear()
    delete document.documentElement.dataset.messageTextSize
  })

  it('offers three sizes and applies the choice live', () => {
    render(<MessageTextSizeSetting />)
    const group = screen.getByRole('radiogroup', { name: 'Message text size' })
    expect(screen.getByRole('radio', { name: 'Default' })).toHaveAttribute('aria-checked', 'true')
    expect(group).toHaveTextContent('Small')
    fireEvent.click(screen.getByRole('radio', { name: 'Large' }))
    expect(screen.getByRole('radio', { name: 'Large' })).toHaveAttribute('aria-checked', 'true')
    expect(document.documentElement.dataset.messageTextSize).toBe('large')
    expect(localStorage.getItem(MESSAGE_TEXT_SIZE_STORAGE_KEY)).toBe('large')
    expect(screen.getByLabelText('Message text preview')).toBeVisible()
  })
})
