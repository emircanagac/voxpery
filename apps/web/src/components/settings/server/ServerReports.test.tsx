import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { ServerReportEntry } from '../../../api'
import ServerReports from './ServerReports'

vi.mock('../../../api', async (original) => ({
  ...await original<object>(),
  serverApi: {
    listTimeouts: vi.fn().mockResolvedValue([]),
    listRaidEvents: vi.fn().mockResolvedValue([]),
    listVoiceRestrictions: vi.fn().mockResolvedValue([]),
  },
}))

const report = (id: string, extra: Partial<ServerReportEntry>): ServerReportEntry => ({
  id, server_id: 's', reporter_user_id: 'r', reporter_username: 'lena', reported_user_id: id, reported_username: id,
  channel_id: 'c', channel_name: 'general', message_id: `message-${id}`, message_excerpt: 'rude words', reason: 'spam', details: null,
  status: 'open', created_at: '2026-01-01T10:00:00Z', resolved_at: null, resolved_by: null, resolved_by_username: null, ...extra,
})

async function open(entries: ServerReportEntry[]) {
  render(
    <ServerReports
      serverId="s"
      reports={{ entries, refresh: vi.fn() } as never}
      canListReports
      canModerateMessages
      canTimeOut={(id) => id !== 'owner'}
      onOpenMessage={vi.fn()}
    />,
  )
  return (name: string) => screen.findByText(name).then((found) => within(found.closest('article')!))
}

describe('ServerReports', () => {
  it('offers a timeout only for people the viewer may time out', async () => {
    const card = await open([report('owner', {}), report('member', {})])
    expect((await card('member')).getByRole('button', { name: 'Time out' })).toBeVisible()
    expect((await card('owner')).queryByRole('button', { name: 'Time out' })).not.toBeInTheDocument()
  })

  it('says that the reported message is deleted', async () => {
    const card = await open([
      report('gone', { message_id: null, about_message: true }),
      report('person', { message_id: null, message_excerpt: null, channel_id: null, channel_name: null, about_message: false }),
    ])
    expect((await card('gone')).getByText(/^Deleted message in #general · reported by lena/)).toBeVisible()
    expect((await card('person')).getByText(/^Member · reported by lena/)).toBeVisible()
  })
})
