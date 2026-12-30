import { describe, expect, it, vi } from 'vitest'
import swSource from '../public/sw.js?raw'

type Listener = (event: Record<string, unknown>) => void

/** Runs public/sw.js against a fake worker scope and returns its event listeners. */
function loadServiceWorker(clients: Record<string, unknown> = {}, caches: Record<string, unknown> = {}, search = '') {
  const listeners: Record<string, Listener> = {}
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const self = {
    addEventListener: (type: string, listener: Listener) => { listeners[type] = listener },
    registration: { showNotification },
    location: { origin: 'https://voxpery.test', search },
    clients,
    skipWaiting: vi.fn(),
  }
  new Function('self', 'caches', 'fetch', swSource)(self, caches, vi.fn())
  return { listeners, showNotification }
}

function pushEvent(data: unknown) {
  let pending: Promise<unknown> = Promise.resolve()
  return {
    event: {
      data: data === undefined ? null : { json: () => data },
      waitUntil: (promise: Promise<unknown>) => { pending = promise },
    },
    done: () => pending,
  }
}

describe('service worker cache', () => {
  it('deletes the files of other builds when it takes over', async () => {
    const own = 'voxpery-static-__VOXPERY_BUILD__'
    const deleted: string[] = []
    const claim = vi.fn().mockResolvedValue(undefined)
    const { listeners } = loadServiceWorker({ claim }, {
      keys: vi.fn().mockResolvedValue(['voxpery-static-v3', 'voxpery-static-0123456789ab', own]),
      delete: vi.fn(async (key: string) => { deleted.push(key); return true }),
    })
    let pending: Promise<unknown> = Promise.resolve()
    listeners.activate({ waitUntil: (promise: Promise<unknown>) => { pending = promise } })
    await pending

    expect(deleted).toEqual(['voxpery-static-v3', 'voxpery-static-0123456789ab'])
    expect(claim).toHaveBeenCalled()
  })
})

describe('service worker push', () => {
  it('shows a DM push with its target and without message text', async () => {
    const { listeners, showNotification } = loadServiceWorker()
    const push = pushEvent({ type: 'dm', sender: 'Ada', channel_id: 'dm-1' })
    listeners.push(push.event)
    await push.done()

    expect(showNotification).toHaveBeenCalledWith('Ada', expect.objectContaining({
      body: 'sent you a direct message',
      tag: 'dm:dm-1',
      data: { target: { kind: 'dm', channelId: 'dm-1', messageId: null } },
    }))
  })

  it('shows a voice join push that opens the voice channel', async () => {
    const { listeners, showNotification } = loadServiceWorker()
    const push = pushEvent({ type: 'voice_join', sender: 'Ada', others: 2, channel: 'Gaming', server: 'Crew', server_id: 's1', channel_id: 'v1' })
    listeners.push(push.event)
    await push.done()

    expect(showNotification).toHaveBeenCalledWith('Ada and 2 others are in Gaming', expect.objectContaining({
      body: 'Crew',
      tag: 'voice-join:v1',
      data: { target: { kind: 'voice_channel', serverId: 's1', channelId: 'v1' } },
    }))
  })

  it('shows a mention push that opens the channel', async () => {
    const { listeners, showNotification } = loadServiceWorker()
    const push = pushEvent({ type: 'mention', sender: 'Ada', server_id: 's1', channel_id: 'c1' })
    listeners.push(push.event)
    await push.done()

    expect(showNotification).toHaveBeenCalledWith('Ada', expect.objectContaining({
      body: 'mentioned you',
      data: { target: { kind: 'server_channel', serverId: 's1', channelId: 'c1' } },
    }))
  })

  it('writes in the language it was registered with', async () => {
    const { listeners, showNotification } = loadServiceWorker({}, {}, '?lang=tr')
    for (const data of [
      { type: 'dm', sender: 'Ada', channel_id: 'dm-1' },
      { type: 'mention', sender: 'Ada', server_id: 's1', channel_id: 'c1' },
      { type: 'voice_join', sender: 'Ada', others: 1, channel: 'Oyun', server: 'Ekip', server_id: 's1', channel_id: 'v1' },
      undefined,
    ]) {
      const push = pushEvent(data)
      listeners.push(push.event)
      await push.done()
    }
    expect(showNotification.mock.calls.map(([title, options]) => [title, options.body])).toEqual([
      ['Ada', 'sana direkt mesaj gönderdi'],
      ['Ada', 'senden bahsetti'],
      ['Ada ve 1 kişi daha Oyun kanalında', 'Ekip'],
      ['Voxpery', 'Yeni bir bildirimin var.'],
    ])
  })

  it('still shows a notification for a push it cannot read', async () => {
    const { listeners, showNotification } = loadServiceWorker()
    const push = pushEvent(undefined)
    listeners.push(push.event)
    await push.done()

    expect(showNotification).toHaveBeenCalledWith('Voxpery', expect.objectContaining({ data: { target: null } }))
  })

  it('opens a new window at the target when no Voxpery window is open', async () => {
    const openWindow = vi.fn().mockResolvedValue(null)
    const { listeners } = loadServiceWorker({ matchAll: vi.fn().mockResolvedValue([]), openWindow })
    let pending: Promise<unknown> = Promise.resolve()
    const target = { kind: 'dm', channelId: 'dm-1', messageId: null }
    listeners.notificationclick({
      notification: { close: vi.fn(), data: { target } },
      waitUntil: (promise: Promise<unknown>) => { pending = promise },
    })
    await pending

    expect(openWindow).toHaveBeenCalledWith(`/social/dm#notification=${encodeURIComponent(JSON.stringify(target))}`)
  })
})
