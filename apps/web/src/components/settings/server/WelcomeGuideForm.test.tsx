import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Channel } from '../../../api'
import { guideContent, type GuideContent } from './welcomeGuide'
import WelcomeGuideForm from './WelcomeGuideForm'

const channel = (id: string, name: string, channel_type: 'text' | 'voice', position = 0): Channel => (
  { id, server_id: 'server', name, channel_type, position }
)

/** What would be saved after the last change. */
let content: GuideContent
const setContent = (draft: GuideContent) => { content = guideContent(draft) }
function Form({ channels }: { channels: Channel[] }) {
  const [draft, setDraft] = useState<GuideContent>({ enabled: false, title: '', body: '', recommended_channel_ids: [], starter_tasks: [] })
  return <WelcomeGuideForm draft={draft} channels={channels} onChange={(next) => { setContent(next); setDraft(next) }} />
}

describe('WelcomeGuideForm', () => {
  it('turns the guide on and picks text and voice channels', () => {
    render(<Form channels={[channel('text', 'general', 'text'), channel('voice', 'general', 'voice')]} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Welcome guide' }))
    fireEvent.click(screen.getByRole('button', { name: 'Text channel general' }))
    fireEvent.click(screen.getByRole('button', { name: 'Voice channel general' }))
    expect(content).toMatchObject({ enabled: true, recommended_channel_ids: ['text', 'voice'] })
    expect(screen.getByRole('button', { name: 'Voice channel general' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Text channel general' }))
    expect(content.recommended_channel_ids).toEqual(['voice'])
  })

  it('offers no more channels once six are chosen, until one is removed', () => {
    render(<Form channels={Array.from({ length: 7 }, (_, n) => channel(`c${n}`, `room-${n}`, 'text', n))} />)
    const option = (n: number) => screen.getByRole('button', { name: `Text channel room-${n}` })
    for (let n = 0; n < 6; n += 1) {
      expect(option(6)).toBeEnabled()
      fireEvent.click(option(n))
    }
    expect(screen.getByText('6/6')).toBeVisible()
    expect(option(6)).toBeDisabled()
    expect(option(0)).toBeEnabled()
    fireEvent.click(option(0))
    expect(option(6)).toBeEnabled()
  })

  it('adds, removes and saves only written tasks', () => {
    render(<Form channels={[]} />)
    fireEvent.change(screen.getByLabelText('Starter task 1'), { target: { value: 'Say hi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    expect(content.starter_tasks).toEqual(['Say hi'])
    fireEvent.change(screen.getByLabelText('Starter task 2'), { target: { value: 'Pick a role' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove starter task 1' }))
    expect(content.starter_tasks).toEqual(['Pick a role'])
  })
})
