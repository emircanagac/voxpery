import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CONNECT_TIMEOUT_MS, HEARTBEAT_TIMEOUT_MS, setVoiceSessionActive, useSocketStore, websocketReconnectDelayMs } from './socket'
import { act } from '@testing-library/react'

const { reportObservabilityEvent } = vi.hoisted(() => ({
    reportObservabilityEvent: vi.fn(),
}))

vi.mock('../observability', () => ({ reportObservabilityEvent }))
const getMe = vi.hoisted(() => vi.fn())
vi.mock('../api/auth', () => ({ authApi: { getMe } }))

// WebSocket ready state constants
const WS_CONNECTING = 0
const WS_OPEN = 1
const WS_CLOSED = 3

// Mock WebSocket
class MockWebSocket {
  static instances: MockWebSocket[] = []

  url: string
  readyState = WS_CONNECTING
  onopen: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
    // Simulate async connection
    setTimeout(() => {
      this.readyState = WS_OPEN
      this.onopen?.(new Event('open'))
    }, 0)
  }

  send(_data: string) {
    void _data
    if (this.readyState !== WS_OPEN) {
      throw new Error('WebSocket is not open')
    }
  }

  close(code = 1000) {
    this.readyState = WS_CLOSED
    this.onclose?.(new CloseEvent('close', { code }))
  }
}

// Mock createWebSocket API
vi.mock('../api/websocket', () => ({
  createWebSocket: (token: string | null) => {
    return new MockWebSocket(`ws://test.local/ws?token=${token}`)
  },
}))

describe('WebSocket Store', () => {
  beforeEach(() => {
    // Reset store state
    useSocketStore.setState({
      socket: null,
      isConnected: false,
      token: null,
      shouldReconnect: false,
      foregroundReconnectAllowed: false,
      listeners: new Set(),
      reconnectListeners: new Set(),
      reconnectAttempt: 0,
      reconnectTimer: null,
      connectionId: 0,
      wasConnectedBefore: false,
      disconnectedSince: null,
    })
    MockWebSocket.instances = []
    reportObservabilityEvent.mockClear()
    getMe.mockReset().mockRejectedValue(new Error('Authentication required'))
    vi.clearAllTimers()
    vi.useFakeTimers()
  })

  afterEach(() => {
    setVoiceSessionActive(false)
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('should initialize with disconnected state', () => {
    const state = useSocketStore.getState()
    expect(state.isConnected).toBe(false)
    expect(state.socket).toBe(null)
    expect(state.token).toBe(null)
  })

  it('should connect to WebSocket with token', async () => {
    const { connect } = useSocketStore.getState()

    act(() => {
      connect('test-token')
    })

    // Wait for connection to open
    await vi.runAllTimersAsync()

    const state = useSocketStore.getState()
    expect(state.token).toBe('test-token')
    expect(state.socket).toBeTruthy()
    expect(state.isConnected).toBe(true)
  })

  it('should disconnect and close socket', async () => {
    const { connect, disconnect } = useSocketStore.getState()

    // Connect first
    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    // Now disconnect
    act(() => {
      disconnect()
    })

    const state = useSocketStore.getState()
    expect(state.isConnected).toBe(false)
    expect(state.token).toBe(null)
  })

  it('should send message when connected', async () => {
    const { connect, send } = useSocketStore.getState()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    const state = useSocketStore.getState()
    const sendSpy = vi.spyOn(state.socket!, 'send')

    act(() => {
      send('test_event', { key: 'value' })
    })

    expect(sendSpy).toHaveBeenCalledWith(
      JSON.stringify({ type: 'test_event', data: { key: 'value' } })
    )
  })

  it('should not send message when disconnected', () => {
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { send } = useSocketStore.getState()

    act(() => {
      send('test_event', { key: 'value' })
    })

    expect(consoleSpy).toHaveBeenCalledWith(
      'Cannot send message, socket not open',
      'test_event'
    )
  })

  it('should subscribe to messages', async () => {
    const { connect, subscribe } = useSocketStore.getState()
    const listener = vi.fn()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    const unsubscribe = subscribe(listener)

    // Simulate incoming message
    const state = useSocketStore.getState()
    const mockMessage = { type: 'MessageCreate', data: { content: 'Hello' } }
    act(() => {
      state.socket?.onmessage?.(
        new MessageEvent('message', { data: JSON.stringify(mockMessage) })
      )
    })

    expect(listener).toHaveBeenCalledWith(mockMessage)

    // Unsubscribe
    unsubscribe()

    // Should not receive further messages
    listener.mockClear()
    act(() => {
      state.socket?.onmessage?.(
        new MessageEvent('message', { data: JSON.stringify(mockMessage) })
      )
    })
    expect(listener).not.toHaveBeenCalled()
  })

  it('delivers an event to every listener even when one of them throws', async () => {
    const { connect, subscribe } = useSocketStore.getState()
    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = vi.fn(() => {
      throw new TypeError('Illegal constructor')
    })
    const after = vi.fn()
    const unsubscribeFailing = subscribe(failing)
    const unsubscribeAfter = subscribe(after)
    const message = { type: 'NewMessage', data: { channel_id: 'c1' } }

    act(() => {
      useSocketStore.getState().socket?.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }))
      useSocketStore.getState().socket?.onmessage?.(new MessageEvent('message', { data: 'not json' }))
    })

    expect(failing).toHaveBeenCalledTimes(1)
    expect(after).toHaveBeenCalledTimes(1)
    expect(after).toHaveBeenCalledWith(message)
    unsubscribeFailing()
    unsubscribeAfter()
    consoleError.mockRestore()
  })

  it('calculates exponential reconnect delays with jitter', () => {
    // The first retry is spread over 0-3 s so clients do not return together after a restart.
    expect(websocketReconnectDelayMs(1, () => 0.5)).toBe(1500)
    expect(websocketReconnectDelayMs(2, () => 0.5)).toBe(2000)
    expect(websocketReconnectDelayMs(3, () => 0.5)).toBe(4000)
    expect(websocketReconnectDelayMs(20, () => 0.5)).toBe(30000)
    expect(websocketReconnectDelayMs(1, () => 0)).toBe(0)
    expect(websocketReconnectDelayMs(1, () => 1)).toBe(3000)
    expect(websocketReconnectDelayMs(2, () => 0)).toBe(1500)
    expect(websocketReconnectDelayMs(2, () => 1)).toBe(2500)
  })

  it('should handle reconnection', async () => {
    const { connect } = useSocketStore.getState()
    const reconnectListener = vi.fn()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    // Register reconnect listener
    const unsubscribe = useSocketStore.getState().onReconnect(reconnectListener)

    // Simulate disconnect
    const state = useSocketStore.getState()
    act(() => {
      state.socket?.close()
    })

    // Wait for auto-reconnect (the first retry comes within 3 s)
    await vi.advanceTimersByTimeAsync(3100)

    expect(reconnectListener).toHaveBeenCalled()
    expect(reportObservabilityEvent.mock.calls).toEqual([
      ['websocket_reconnect_started'],
      ['websocket_reconnect_succeeded'],
    ])
    unsubscribe()
  })

  it('retries at once while in voice so the server keeps the voice session', async () => {
    act(() => {
      useSocketStore.getState().connect('test-token')
    })
    await vi.runAllTimersAsync()
    setVoiceSessionActive(true)

    const timeout = vi.spyOn(globalThis, 'setTimeout')
    act(() => {
      useSocketStore.getState().socket?.close()
    })
    expect(timeout.mock.calls.at(-1)?.[1]).toBe(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(MockWebSocket.instances).toHaveLength(2)
  })

  it('keeps the random first retry outside voice', () => {
    act(() => {
      useSocketStore.getState().connect('test-token')
    })
    return vi.runAllTimersAsync().then(async () => {
      const timeout = vi.spyOn(globalThis, 'setTimeout')
      act(() => {
        useSocketStore.getState().socket?.close()
      })
      const delays = timeout.mock.calls.map((call) => call[1])
      expect(delays.at(-1)).toEqual(expect.any(Number))
      expect(delays.at(-1)).toBeLessThanOrEqual(3000)
      expect(useSocketStore.getState().reconnectTimer).not.toBeNull()
    })
  })

  it('should reconnect web cookie-auth sessions even when token is null', async () => {
    const { connect } = useSocketStore.getState()
    const reconnectListener = vi.fn()

    act(() => {
      connect(null)
    })
    await vi.runAllTimersAsync()

    const unsubscribe = useSocketStore.getState().onReconnect(reconnectListener)

    const state = useSocketStore.getState()
    act(() => {
      state.socket?.close()
    })

    await vi.advanceTimersByTimeAsync(3100)

    const next = useSocketStore.getState()
    expect(next.socket).toBeTruthy()
    expect(next.isConnected).toBe(true)
    expect(reconnectListener).toHaveBeenCalled()
    unsubscribe()
  })

  it('reconnects and refreshes after the server closes for missed events', async () => {
    const { connect, onReconnect } = useSocketStore.getState()
    const refresh = vi.fn()
    const unsubscribe = onReconnect(refresh)

    await act(async () => {
      connect('test-token')
      await vi.advanceTimersByTimeAsync(10)
    })
    expect(refresh).not.toHaveBeenCalled()

    await act(async () => {
      MockWebSocket.instances[0].close(1013)
      await vi.advanceTimersByTimeAsync(3100)
    })

    expect(MockWebSocket.instances).toHaveLength(2)
    expect(useSocketStore.getState().isConnected).toBe(true)
    expect(refresh).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('should not call removed reconnect listeners', async () => {
    const { connect } = useSocketStore.getState()
    const reconnectListener = vi.fn()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    const unsubscribe = useSocketStore.getState().onReconnect(reconnectListener)
    unsubscribe()

    act(() => {
      useSocketStore.getState().socket?.close()
    })

    await vi.advanceTimersByTimeAsync(1300)

    expect(reconnectListener).not.toHaveBeenCalled()
  })

  it('should not reconnect after auth-expired close code', async () => {
    const { connect } = useSocketStore.getState()
    const reconnectListener = vi.fn()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    const unsubscribe = useSocketStore.getState().onReconnect(reconnectListener)

    act(() => {
      useSocketStore.getState().socket?.close(4001)
    })

    await vi.advanceTimersByTimeAsync(30000)

    const state = useSocketStore.getState()
    expect(state.socket).toBe(null)
    expect(state.isConnected).toBe(false)
    expect(state.shouldReconnect).toBe(false)
    expect(reconnectListener).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('asks the server whether the session ended, and reconnects when it did not', async () => {
    useSocketStore.getState().connect('test-token')
    await vi.runAllTimersAsync()
    // Offline at first, then the server still knows this session.
    getMe.mockReset().mockRejectedValueOnce(new Error('Network error')).mockResolvedValue({ id: 'me' })
    useSocketStore.getState().socket?.close(4001)
    await vi.advanceTimersByTimeAsync(0)
    expect(getMe).toHaveBeenCalledExactlyOnceWith('test-token')
    expect(MockWebSocket.instances).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(30000)
    expect(getMe).toHaveBeenCalledTimes(2)
    expect(MockWebSocket.instances).toHaveLength(2)
    expect(useSocketStore.getState().isConnected).toBe(true)
  })

  it('checks the session once when a dropped connection is refused again', async () => {
    getMe.mockRejectedValue(new Error('Network error'))
    act(() => useSocketStore.getState().connect(null))
    await vi.runAllTimersAsync()
    act(() => MockWebSocket.instances[0].close(1006))
    expect(getMe).not.toHaveBeenCalled()
    for (let retry = 1; retry <= 3; retry++) {
      while (MockWebSocket.instances.length <= retry) await vi.advanceTimersToNextTimerAsync()
      const refused = MockWebSocket.instances[retry]
      act(() => refused.close(1006))
      refused.onopen = null
    }
    expect(getMe).toHaveBeenCalledTimes(1)
    expect(useSocketStore.getState().shouldReconnect).toBe(true)
  })

  it('stays disconnected when the person signs out while the session is being checked', async () => {
    useSocketStore.getState().connect('test-token')
    await vi.runAllTimersAsync()
    let answer: (user: unknown) => void = () => {}
    getMe.mockReset().mockReturnValue(new Promise((resolve) => { answer = resolve }))
    useSocketStore.getState().socket?.close(4001)
    useSocketStore.getState().disconnect()
    answer({ id: 'me' })
    await vi.advanceTimersByTimeAsync(30000)
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('keeps reconnecting after the eighth attempt and reports the long outage once', async () => {
    const { connect } = useSocketStore.getState()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    act(() => {
      useSocketStore.setState({ reconnectAttempt: 8 })
      useSocketStore.getState().socket?.close()
    })

    expect(useSocketStore.getState().reconnectAttempt).toBe(9)
    expect(useSocketStore.getState().disconnectedSince).not.toBe(null)
    await vi.advanceTimersByTimeAsync(38000)

    const state = useSocketStore.getState()
    expect(state.shouldReconnect).toBe(true)
    expect(state.isConnected).toBe(true)
    expect(state.reconnectAttempt).toBe(0)
    expect(state.disconnectedSince).toBe(null)
    expect(MockWebSocket.instances).toHaveLength(2)
    expect(reportObservabilityEvent.mock.calls.filter(([name]) => name === 'websocket_reconnect_exhausted')).toHaveLength(1)
  })

  it('should not create duplicate sockets while connecting', () => {
    const { connect } = useSocketStore.getState()

    act(() => {
      connect('test-token')
      connect('test-token')
    })

    expect(MockWebSocket.instances).toHaveLength(1)
  })

  it('retries a long-disconnected cookie-auth connection on foreground without duplicate sockets', async () => {
    useSocketStore.getState().connect(null)
    await vi.runAllTimersAsync()
    const onReconnect = vi.fn()
    useSocketStore.getState().onReconnect(onReconnect)
    useSocketStore.setState({ reconnectAttempt: 8 })
    useSocketStore.getState().socket?.close()
    expect(useSocketStore.getState().shouldReconnect).toBe(true)
    useSocketStore.getState().resumeConnection()
    useSocketStore.getState().resumeConnection()
    await vi.runAllTimersAsync()
    expect(MockWebSocket.instances).toHaveLength(2)
    expect(useSocketStore.getState().isConnected).toBe(true)
    expect(onReconnect).toHaveBeenCalledOnce()
  })

  it.each(['expired', 'logout'])('does not reconnect on foreground after %s', async (reason) => {
    useSocketStore.getState().connect(null)
    await vi.runAllTimersAsync()
    if (reason === 'expired') useSocketStore.getState().socket?.close(4001)
    else useSocketStore.getState().disconnect()
    useSocketStore.getState().resumeConnection()
    await vi.advanceTimersByTimeAsync(30000)
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(useSocketStore.getState().isConnected).toBe(false)
  })

  it('accelerates a pending retry on foreground without leaving its timer active', async () => {
    useSocketStore.getState().connect(null)
    await vi.runAllTimersAsync()
    useSocketStore.getState().socket?.close()
    useSocketStore.getState().resumeConnection()
    await vi.runAllTimersAsync()
    expect(MockWebSocket.instances).toHaveLength(2)
    expect(useSocketStore.getState().reconnectTimer).toBe(null)
  })

  it('should clear pending reconnect timers on disconnect', async () => {
    const { connect, disconnect } = useSocketStore.getState()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    act(() => {
      useSocketStore.getState().socket?.close()
      disconnect()
    })

    await vi.advanceTimersByTimeAsync(2000)

    const state = useSocketStore.getState()
    expect(state.socket).toBe(null)
    expect(state.isConnected).toBe(false)
    expect(state.shouldReconnect).toBe(false)
    expect(MockWebSocket.instances).toHaveLength(1)
  })

  describe('silent network loss', () => {
    const receive = (type: string) => act(() => {
      useSocketStore.getState().socket?.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ type, data: {} }) }))
    })
    const connectNow = async () => {
      act(() => useSocketStore.getState().connect('test-token'))
      await vi.advanceTimersByTimeAsync(1)
    }

    it('gives the connection up and reconnects when the heartbeat stops', async () => {
      const listener = vi.fn()
      await connectNow()
      useSocketStore.getState().subscribe(listener)
      receive('Heartbeat')
      expect(listener).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(30_000)
      receive('Heartbeat')
      await vi.advanceTimersByTimeAsync(30_000)
      expect(useSocketStore.getState().isConnected).toBe(true)

      await vi.advanceTimersByTimeAsync(HEARTBEAT_TIMEOUT_MS)
      expect(MockWebSocket.instances[0].readyState).toBe(WS_CLOSED)
      expect(MockWebSocket.instances).toHaveLength(2)
      expect(useSocketStore.getState().isConnected).toBe(true)
    })

    it('remembers when messages came again after a silence', async () => {
      useSocketStore.setState({ silenceEndedAt: -Infinity })
      await connectNow()
      receive('Heartbeat')
      await vi.advanceTimersByTimeAsync(15_000)
      receive('Heartbeat')
      expect(useSocketStore.getState().silenceEndedAt).toBe(-Infinity)
      await vi.advanceTimersByTimeAsync(30_000)
      receive('VoiceStateUpdate')
      expect(useSocketStore.getState().silenceEndedAt).toBe(Date.now())
      expect(MockWebSocket.instances).toHaveLength(1)

      // What is sent now could wait for a long time, so a call takes a new connection.
      expect(useSocketStore.getState().replaceStalledConnection()).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(MockWebSocket.instances).toHaveLength(2)
      expect(useSocketStore.getState().isConnected).toBe(true)
      receive('Heartbeat')
      expect(useSocketStore.getState().replaceStalledConnection()).toBe(false)
      expect(MockWebSocket.instances).toHaveLength(2)
    })

    it('leaves a server alone that sends no heartbeat', async () => {
      await connectNow()
      receive('UserUpdated')
      await vi.advanceTimersByTimeAsync(HEARTBEAT_TIMEOUT_MS * 5)
      expect(MockWebSocket.instances).toHaveLength(1)
    })

    it('waits for messages that arrived during sleep before giving up', async () => {
      await connectNow()
      receive('Heartbeat')
      vi.setSystemTime(Date.now() + 3_600_000)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(useSocketStore.getState().isConnected).toBe(true)
      receive('Heartbeat')
      await vi.advanceTimersByTimeAsync(10_000)
      expect(MockWebSocket.instances).toHaveLength(1)
    })

    it('gives up an attempt that gets no answer', async () => {
      vi.spyOn(MockWebSocket.prototype, 'close').mockImplementation(() => {})
      act(() => useSocketStore.getState().connect('test-token'))
      MockWebSocket.instances[0].onopen = null
      await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS)
      expect(useSocketStore.getState().disconnectedSince).not.toBeNull()
      await vi.advanceTimersByTimeAsync(3_001)
      expect(MockWebSocket.instances).toHaveLength(2)
    })
  })

  it('should handle multiple subscribers', async () => {
    const { connect, subscribe } = useSocketStore.getState()
    const listener1 = vi.fn()
    const listener2 = vi.fn()

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    subscribe(listener1)
    subscribe(listener2)

    // Simulate incoming message
    const state = useSocketStore.getState()
    const mockMessage = { type: 'ChannelUpdate', data: { id: '1' } }
    act(() => {
      state.socket?.onmessage?.(
        new MessageEvent('message', { data: JSON.stringify(mockMessage) })
      )
    })

    expect(listener1).toHaveBeenCalledWith(mockMessage)
    expect(listener2).toHaveBeenCalledWith(mockMessage)
  })

  it('should handle malformed JSON gracefully', async () => {
    const { connect, subscribe } = useSocketStore.getState()
    const listener = vi.fn()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    act(() => {
      connect('test-token')
    })
    await vi.runAllTimersAsync()

    subscribe(listener)

    // Send invalid JSON
    const state = useSocketStore.getState()
    act(() => {
      state.socket?.onmessage?.(new MessageEvent('message', { data: 'invalid json' }))
    })

    expect(listener).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalledWith('WS Parse error', expect.any(Error))
  })
})
