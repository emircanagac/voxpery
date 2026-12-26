import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SettingsSegmented, SettingsSwitch } from './SettingsParts'

function Choice({ start }: { start: 'a' | 'b' | 'c' | null }) {
  const [value, setValue] = useState(start)
  return <SettingsSegmented label="Pick" value={value} options={(['a', 'b', 'c'] as const).map((id) => ({ value: id, label: id }))} onChange={setValue} />
}

describe('settings parts', () => {
  it('tells screen readers whether a switch is on', () => {
    const onChange = vi.fn()
    render(<SettingsSwitch checked label="Sounds" onChange={onChange} />)
    const sounds = screen.getByRole('switch', { name: 'Sounds' })
    expect(sounds).toBeChecked()
    fireEvent.click(sounds)
    expect(onChange).toHaveBeenCalledWith(false)
  })

  it('moves a segmented choice with the arrow keys and wraps around', () => {
    render(<Choice start="b" />)
    const radio = (name: string) => screen.getByRole('radio', { name })
    radio('b').focus()
    fireEvent.keyDown(radio('b'), { key: 'ArrowRight' })
    expect(radio('c')).toHaveFocus()
    expect(radio('c')).toBeChecked()
    fireEvent.keyDown(radio('c'), { key: 'ArrowRight' })
    expect(radio('a')).toBeChecked()
    expect(radio('a')).toHaveAttribute('tabindex', '0')
    expect(radio('c')).toHaveAttribute('tabindex', '-1')
  })

  it('stays reachable with Tab when no option is in use', () => {
    render(<Choice start={null} />)
    expect(screen.getByRole('radio', { name: 'a' })).toHaveAttribute('tabindex', '0')
  })
})
