import { beforeEach, describe, it, expect, afterEach, vi } from 'vitest'
import {
  createWebSocket,
  describeAuthError,
  setAuthFailureHandler,
  getAuthErrorMessage,
  isAuthError,
  shouldUseTauriHttpPluginForApiBase,
} from './api'
import { apiFetch, markAuthSessionChanged } from './api/client'
import { isServerConnectionError } from './connectionError'

class MockWebSocket {
  url: string
  protocols?: string | string[]
  constructor(url: string, protocols?: string | string[]) {
    this.url = url
    this.protocols = protocols
  }
}

const OriginalWebSocket = globalThis.WebSocket

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  globalThis.WebSocket = MockWebSocket as any
})

afterEach(() => {
  vi.unstubAllGlobals()
  setAuthFailureHandler(null)
  globalThis.WebSocket = OriginalWebSocket
})

describe('API Error Handling', () => {
  it('lets the bootstrap own its 401 while other protected API failures still clear auth', async () => {
    const onExpired = vi.fn()
    setAuthFailureHandler(onExpired)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })))
    await expect(apiFetch('/api/auth/session')).rejects.toThrow('Unauthorized')
    expect(onExpired).not.toHaveBeenCalled()
    await expect(apiFetch('/api/friends')).rejects.toThrow('Unauthorized')
    expect(onExpired).toHaveBeenCalledTimes(1)
  })
  it('keeps the session when an older server answers a wrong current password with 401', async () => {
    const onExpired = vi.fn()
    setAuthFailureHandler(onExpired)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Invalid credentials' }), { status: 401 })))
    await expect(apiFetch('/api/auth/change-password', { method: 'POST', body: {} })).rejects.toThrow('Invalid credentials')
    expect(onExpired).not.toHaveBeenCalled()
  })
  it('announces JSON only when there is a body', async () => {
    const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response('{}'))
    vi.stubGlobal('fetch', request)
    await apiFetch('/api/servers/s/members/u', { method: 'DELETE' })
    await apiFetch('/api/servers/s/members/u', { method: 'DELETE', body: { reason: 'spam' } })
    expect(request.mock.calls.map(([, init]) => init.headers)).toEqual([{}, { 'Content-Type': 'application/json' }])
  })
  it('ignores a late 401 from a request that started before the session changed', async () => {
    const onExpired = vi.fn()
    setAuthFailureHandler(onExpired)
    let respond!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { respond = resolve })))
    const stale = apiFetch('/api/servers')
    markAuthSessionChanged()
    respond(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }))
    await expect(stale).rejects.toThrow('Unauthorized')
    expect(onExpired).not.toHaveBeenCalled()
  })

  it('sends a new login only after the previous logout response has arrived', async () => {
    const calls: string[] = []
    let finishLogout!: () => void
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      calls.push(new URL(url).pathname)
      if (url.endsWith('/api/auth/logout')) {
        return new Promise<Response>(resolve => { finishLogout = () => resolve(new Response('{}', { status: 200 })) })
      }
      return Promise.resolve(new Response(JSON.stringify({ token: 't', user: { id: 'u' } }), { status: 200 }))
    }))
    const { authApi } = await import('./api')
    const logout = authApi.logout(null)
    const login = authApi.login('user', 'secret')
    await Promise.resolve()
    expect(calls).toEqual(['/api/auth/logout'])
    finishLogout()
    await logout
    await login
    expect(calls).toEqual(['/api/auth/logout', '/api/auth/login'])
  })

  it('aborts a request that never responds and reports a connection timeout', async () => {
    vi.useFakeTimers()
    try {
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      }))
      vi.stubGlobal('fetch', fetchMock)
      const pending = expect(apiFetch('/api/friends')).rejects.toThrow('did not respond in time')
      await vi.advanceTimersByTimeAsync(30_000)
      await pending
      expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses a shorter deadline for logout so desktop sign-in is never blocked for long', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })))
      const { authApi } = await import('./api')
      const pending = expect(authApi.logout(null)).rejects.toThrow('did not respond in time')
      await vi.advanceTimersByTimeAsync(10_000)
      await pending
    } finally {
      vi.useRealTimers()
    }
  })

  it('tells the user a server cannot be reached without technical details', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const unreachable = 'Could not reach the server. Check your connection and try again.'
    const { apiDownload, apiMultipartFetch } = await import('./api/client')
    for (const request of [apiFetch('/api/friends'), apiMultipartFetch('/api/attachments', new FormData()), apiDownload('/api/auth/export')]) {
      const error: unknown = await request.catch((err: unknown) => err)
      expect(isServerConnectionError(error)).toBe(true)
      expect((error as Error).message).toBe(unreachable)
      expect(describeAuthError(error, 'Login failed')).toBe(unreachable)
    }
    // The reason is still there for whoever looks into it.
    expect(warn).toHaveBeenCalledTimes(3)
    expect(warn.mock.calls[0]).toContainEqual(new TypeError('Failed to fetch'))
    warn.mockRestore()
  })

  it('keeps the code of server errors in sign-in forms', () => {
    expect(describeAuthError(new Error('ACCOUNT_DISABLED:This account has been disabled'), 'Login failed'))
      .toBe('This account has been disabled (Error code: ACCOUNT_DISABLED)')
    expect(describeAuthError(new Error(''), 'Login failed')).toBe('Login failed')
  })

  describe('getAuthErrorMessage', () => {
    it('should parse error with code prefix', () => {
      const err = new Error('INVALID_CREDENTIALS:Wrong password')
      const result = getAuthErrorMessage(err)

      expect(result.code).toBe('INVALID_CREDENTIALS')
      expect(result.message).toBe('Wrong password')
    })

    it('should handle connection errors', () => {
      const err = new Error('CONNECTION_ERROR:Cannot connect to server')
      const result = getAuthErrorMessage(err)

      expect(result.code).toBe('CONNECTION_ERROR')
      expect(result.message).toContain('Cannot connect')
    })

    it('should handle errors without code', () => {
      const err = new Error('Something went wrong')
      const result = getAuthErrorMessage(err)

      expect(result.code).toBeUndefined()
      expect(result.message).toBe('Something went wrong')
    })

    it('should handle non-Error objects', () => {
      const err = 'String error'
      const result = getAuthErrorMessage(err)

      expect(result.message).toBe('String error')
    })
  })

  describe('isAuthError', () => {
    it('should detect authentication errors', () => {
      expect(isAuthError(new Error('Authentication required'))).toBe(true)
      expect(isAuthError(new Error('Invalid credentials'))).toBe(true)
      expect(isAuthError(new Error('Unauthorized'))).toBe(true)
    })

    it('should not detect non-auth errors', () => {
      expect(isAuthError(new Error('Network error'))).toBe(false)
      expect(isAuthError(new Error('Server error'))).toBe(false)
      // The 503 the server sends when it cannot check the session must not end it.
      expect(isAuthError(new Error('Service temporarily unavailable'))).toBe(false)
    })
  })

  describe('createWebSocket', () => {
    it('uses websocket protocol auth when token is provided', () => {
      const ws = createWebSocket('abc123') as unknown as MockWebSocket
      expect(ws.url).toMatch(/\/ws$/)
      expect(ws.url).not.toContain('token=')
      expect(ws.protocols).toEqual(['voxpery.auth', 'abc123'])
    })

    it('does not attach token in URL when token is null', () => {
      const ws = createWebSocket(null) as unknown as MockWebSocket
      expect(ws.url).toMatch(/\/ws$/)
      expect(ws.url).not.toContain('token=')
      expect(ws.protocols).toBeUndefined()
    })
  })

  describe('shouldUseTauriHttpPluginForApiBase', () => {
    it('uses the Tauri HTTP plugin for production desktop API calls', () => {
      expect(shouldUseTauriHttpPluginForApiBase(true, 'https://api.voxpery.com')).toBe(true)
    })

    it('keeps local desktop development on browser fetch for loopback APIs', () => {
      expect(shouldUseTauriHttpPluginForApiBase(true, 'http://localhost:3001')).toBe(false)
      expect(shouldUseTauriHttpPluginForApiBase(true, 'http://127.0.0.1:3001')).toBe(false)
    })

    it('does not use the Tauri HTTP plugin outside desktop', () => {
      expect(shouldUseTauriHttpPluginForApiBase(false, 'https://api.voxpery.com')).toBe(false)
    })
  })
})
