import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class WorkletNode {
  static last: WorkletNode
  port = { onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: vi.fn() }
  onprocessorerror: (() => void) | null = null
  disconnect = vi.fn()
  constructor() { WorkletNode.last = this }
}

const context = () => ({ audioWorklet: { addModule: vi.fn(async () => {}) } }) as unknown as BaseAudioContext
const wasmRequests = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('.wasm')).length
const sent = () => WorkletNode.last.port.postMessage.mock.calls.map(([command]) => (command as { type: string }).type)

describe('loading RNNoise', () => {
  let rnnoise: typeof import('./rnnoise')

  beforeEach(async () => {
    localStorage.clear()
    vi.stubGlobal('AudioWorkletNode', WorkletNode)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ArrayBuffer(8))))
    vi.resetModules()
    rnnoise = await import('./rnnoise')
  })
  afterEach(() => vi.unstubAllGlobals())

  it('fetches its files ahead once, and only for people who will use them', () => {
    localStorage.setItem('voxpery-settings-noise-suppression', '0')
    rnnoise.preloadRnnoise()
    expect(fetch).not.toHaveBeenCalled()

    localStorage.setItem('voxpery-settings-noise-suppression', '1')
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValueOnce('Mozilla/5.0 (Linux; Android 14) Mobile')
    rnnoise.preloadRnnoise()
    expect(fetch).not.toHaveBeenCalled()

    rnnoise.preloadRnnoise()
    rnnoise.preloadRnnoise()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('loads the WebAssembly when noise suppression is first switched on', async () => {
    const node = await rnnoise.createRnnoiseNode(context(), false)
    expect(node.getStatus()).toBe('disabled')
    expect(wasmRequests()).toBe(0)

    node.setEnabled(true)
    await vi.waitFor(() => expect(sent()).toEqual(['set-enabled', 'load']))
    WorkletNode.last.port.onmessage!({ data: { type: 'ready' } })
    expect(node.getStatus()).toBe('ready')

    node.setEnabled(false)
    node.setEnabled(true)
    expect(node.getStatus()).toBe('ready')
    expect(wasmRequests()).toBe(1)
  })

  it('passes audio through when it cannot be loaded, and tries again when switched on again', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }))
    const node = await rnnoise.createRnnoiseNode(context(), true)
    expect(await node.waitUntilReady()).toBe('failed')
    expect(sent()).toEqual(['load-failed'])

    node.setEnabled(true)
    await vi.waitFor(() => expect(sent()).toEqual(['load-failed', 'set-enabled', 'load']))
  })

  it('keeps the microphone audible when it takes too long, until it is ready', async () => {
    const node = await rnnoise.createRnnoiseNode(context(), true)
    const switches = () => WorkletNode.last.port.postMessage.mock.calls
      .map(([command]) => command as { type: string; enabled?: boolean })
      .filter(({ type }) => type === 'set-enabled').map(({ enabled }) => enabled)
    expect(await node.waitUntilReady(1)).toBe('failed')
    expect(switches()).toEqual([false])

    // The microphone's setup applies the setting right after the wait.
    node.setEnabled(true)
    expect(switches()).toEqual([false, false])

    WorkletNode.last.port.onmessage!({ data: { type: 'ready' } })
    expect(switches()).toEqual([false, false, true])
    expect(node.getStatus()).toBe('ready')
  })
})
