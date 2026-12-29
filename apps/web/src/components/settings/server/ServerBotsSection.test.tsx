import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ServerBotsSection from './ServerBotsSection'

const api = vi.hoisted(() => ({ listBots: vi.fn(), createBot: vi.fn(), resetBotToken: vi.fn(), deleteBot: vi.fn() }))
vi.mock('../../../api', async (original) => ({ ...await original<object>(), serverApi: api }))

const bot = {
  user_id: 'bot-1', username: 'helper', created_at: '2026-12-01T00:00:00.000Z', token_created_at: '2026-12-01T00:00:00.000Z', is_member: true,
}
const confirm = (name: string) => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

describe('ServerBotsSection', () => {
  beforeEach(() => {
    Object.values(api).forEach((mock) => mock.mockReset())
    api.listBots.mockResolvedValue([bot])
  })

  it('creates a bot and shows its token until it is dismissed', async () => {
    api.createBot.mockResolvedValue({ ...bot, user_id: 'bot-2', username: 'greeter', token: 'vxb_new' })
    render(<ServerBotsSection serverId="server-1" />)
    await screen.findByText('helper')

    fireEvent.change(screen.getByLabelText('Bot username'), { target: { value: ' greeter ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create bot' }))

    expect(await screen.findByText('vxb_new')).toBeInTheDocument()
    expect(api.createBot.mock.calls[0].slice(0, 2)).toEqual(['server-1', 'greeter'])
    expect(screen.getByText('greeter')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByText('vxb_new')).not.toBeInTheDocument()
  })

  it('resets a token only after confirmation', async () => {
    api.resetBotToken.mockResolvedValue({ ...bot, token: 'vxb_reset' })
    render(<ServerBotsSection serverId="server-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reset the token of helper' }))
    expect(api.resetBotToken).not.toHaveBeenCalled()
    confirm('Reset token')
    expect(await screen.findByText('vxb_reset')).toBeInTheDocument()
  })

  it('deletes a bot after confirmation and reports failures', async () => {
    api.deleteBot.mockRejectedValueOnce(new Error('Try again')).mockResolvedValueOnce(undefined)
    render(<ServerBotsSection serverId="server-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Delete helper' }))
    confirm('Delete bot')
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again')
    expect(screen.getByText('helper')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete helper' }))
    confirm('Delete bot')
    await waitFor(() => expect(screen.queryByText('helper')).not.toBeInTheDocument())
  })
})
