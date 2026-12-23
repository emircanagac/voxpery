import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AvatarDrawingPicker from './AvatarDrawingPicker'
import { AVATAR_DRAWINGS, renderDrawing } from '../avatarDrawings'

vi.mock('../avatarDrawings', async (original) => ({
  ...await original<typeof import('../avatarDrawings')>(),
  renderDrawing: vi.fn(async (id: string) => `data:image/png;base64,${id}`),
}))

describe('AvatarDrawingPicker', () => {
  it('saves the chosen drawing once, however often it is clicked', async () => {
    let finish: (saved: boolean) => void = () => {}
    const onSave = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve }))
    render(<AvatarDrawingPicker onSave={onSave} />)
    const cat = await screen.findByRole('button', { name: 'Use the Cat drawing' })
    expect(screen.getAllByRole('button')).toHaveLength(Object.keys(AVATAR_DRAWINGS).length)
    fireEvent.click(cat)
    fireEvent.click(cat)
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('data:image/png;base64,cat'))
    expect(onSave).toHaveBeenCalledTimes(1)
    finish(true)
    await waitFor(() => expect(cat).toHaveAttribute('aria-disabled', 'false'))
  })

  it('says when a drawing cannot be prepared', async () => {
    vi.mocked(renderDrawing).mockRejectedValueOnce(new Error('no canvas'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const onSave = vi.fn(async () => true)
    render(<AvatarDrawingPicker onSave={onSave} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Use the Owl drawing' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the drawings. Try again.')
    expect(onSave).not.toHaveBeenCalled()
  })
})
