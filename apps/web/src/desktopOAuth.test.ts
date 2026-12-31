import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDesktopOAuthDeepLinkHandler,
  desktopSignInCodeUrl,
  parseDesktopOAuthDeepLink,
  registerDesktopOAuthDeepLinks,
  setDesktopSignInCodeHandler,
  submitDesktopSignInCode,
  type DesktopOAuthDeepLinkSources,
} from './desktopOAuth'
import { TwoStepRequiredError } from './api'
import { ROUTES } from './routes'
import type { UserPublic } from './api'

const user = { id: 'user-1', username: 'desktop-user' } as UserPublic
const code = '0123456789abcdef0123456789abcdef'

function deepLinkSources(currentUrls: string[]): DesktopOAuthDeepLinkSources & { open: (urls: string[]) => void } {
  let opened: ((urls: string[]) => void) | undefined
  return {
    getCurrent: vi.fn().mockResolvedValue(currentUrls),
    getPending: vi.fn().mockResolvedValue([]),
    onOpenUrl: vi.fn(async (handler) => {
      opened = handler
      return vi.fn()
    }),
    listenCustom: vi.fn().mockResolvedValue(vi.fn()),
    open: (urls) => opened?.(urls),
  }
}

describe('desktop OAuth deep links', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
  })

  it('accepts only the Voxpery auth scheme and strips OAuth parameters from the destination', () => {
    expect(parseDesktopOAuthDeepLink(`voxpery://auth/social/dm?room=1&code=${code}#latest`)).toEqual({
      code,
      error: null,
      redirectTo: '/social/dm?room=1#latest',
    })
    expect(parseDesktopOAuthDeepLink(`voxpery://auth/?code=${code}`)?.redirectTo).toBe(ROUTES.servers)
    expect(parseDesktopOAuthDeepLink(`https://auth/social?code=${code}`)).toBeNull()
    expect(parseDesktopOAuthDeepLink(`voxpery://other/social?code=${code}`)).toBeNull()
    expect(parseDesktopOAuthDeepLink('voxpery://auth/social?code=invalid')).toBeNull()
  })

  it('exchanges a valid startup code once and navigates to the requested app route', async () => {
    const exchangeCode = vi.fn().mockResolvedValue({ token: 'desktop-token', user })
    const setAuth = vi.fn().mockResolvedValue(undefined)
    const clearCodeVerifier = vi.fn()
    const navigate = vi.fn()
    const onObservabilityEvent = vi.fn()
    const handler = createDesktopOAuthDeepLinkHandler({
      getCodeVerifier: () => 'pkce-verifier',
      clearCodeVerifier,
      exchangeCode,
      setAuth,
      navigate,
      onObservabilityEvent,
    })
    const url = `voxpery://auth/servers?code=${code}`

    await handler(url)
    await handler(url)

    expect(exchangeCode).toHaveBeenCalledTimes(1)
    expect(exchangeCode).toHaveBeenCalledWith(code, 'pkce-verifier')
    expect(setAuth).toHaveBeenCalledWith('desktop-token', user)
    expect(clearCodeVerifier).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/servers')
    expect(onObservabilityEvent.mock.calls).toEqual([
      ['desktop_oauth_return_received'],
      ['desktop_oauth_return_succeeded'],
    ])
  })

  it('asks for the code of an account with two-step sign-in, and signs nobody in yet', async () => {
    const challenge = 'a'.repeat(32)
    const setAuth = vi.fn()
    const navigate = vi.fn()
    const onError = vi.fn()
    const handler = createDesktopOAuthDeepLinkHandler({
      getCodeVerifier: () => 'pkce-verifier',
      clearCodeVerifier: vi.fn(),
      exchangeCode: vi.fn().mockRejectedValue(new TwoStepRequiredError('A code is needed', challenge)),
      setAuth,
      navigate,
      onError,
    })

    await handler(`voxpery://auth/social/dm?code=${code}`)

    expect(navigate.mock.calls).toEqual([[`/login?redirect=%2Fsocial%2Fdm#two_step=${challenge}`]])
    expect(setAuth).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('returns to login when the callback cannot be completed', async () => {
    const navigate = vi.fn()
    const onError = vi.fn()
    const onObservabilityEvent = vi.fn()
    const handler = createDesktopOAuthDeepLinkHandler({
      getCodeVerifier: () => null,
      clearCodeVerifier: vi.fn(),
      exchangeCode: vi.fn(),
      setAuth: vi.fn(),
      navigate,
      onError,
      onObservabilityEvent,
    })

    await handler(`voxpery://auth/servers?code=${code}`)

    expect(onError).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/login?error=oauth_failed&redirect=%2Fservers')
    expect(onObservabilityEvent.mock.calls).toEqual([
      ['desktop_oauth_return_received'],
      ['desktop_oauth_return_failed'],
    ])
  })

  it.each(['oauth_cancelled', 'oauth_failed_csrf', 'oauth_unverified_email', 'untrusted_error'])(
    'preserves recognized callback errors and the destination: %s', async (error) => {
      const navigate = vi.fn()
      const exchangeCode = vi.fn()
      const handler = createDesktopOAuthDeepLinkHandler({
        getCodeVerifier: () => 'pkce-verifier', clearCodeVerifier: vi.fn(),
        exchangeCode, setAuth: vi.fn(), navigate,
      })
      await handler(`voxpery://auth/social/dm?room=1&error=${error}#latest`)
      const destination = new URL(navigate.mock.calls[0][0], 'https://voxpery.test')
      expect(destination.pathname).toBe('/login')
      expect(destination.searchParams.get('error')).toBe(error === 'untrusted_error' ? 'oauth_failed' : error)
      expect(destination.searchParams.get('redirect')).toBe('/social/dm?room=1#latest')
      expect(exchangeCode).not.toHaveBeenCalled()
    },
  )

  it('does not report success or navigate into the app before secure persistence', async () => {
    const navigate = vi.fn()
    const events = vi.fn()
    const handler = createDesktopOAuthDeepLinkHandler({
      getCodeVerifier: () => 'pkce-verifier', clearCodeVerifier: vi.fn(),
      exchangeCode: vi.fn().mockResolvedValue({ token: 'desktop-token', user }),
      setAuth: vi.fn().mockRejectedValue(new Error('SECURE_STORAGE_ERROR:Unlock the keyring.')),
      navigate, onObservabilityEvent: events,
    })
    await handler(`voxpery://auth/servers?code=${code}`)
    expect(navigate).toHaveBeenCalledWith('/login?error=oauth_failed&redirect=%2Fservers')
    expect(events).not.toHaveBeenCalledWith('desktop_oauth_return_succeeded')
  })

  it('registers runtime listeners and processes the cold-start URL from getCurrent', async () => {
    let opened: ((urls: string[]) => void) | undefined
    let custom: ((url: string) => void) | undefined
    const disposeOpen = vi.fn()
    const disposeCustom = vi.fn()
    const sources: DesktopOAuthDeepLinkSources = {
      getCurrent: vi.fn().mockResolvedValue([`voxpery://auth/servers?code=${code}`]),
      getPending: vi.fn().mockResolvedValue([]),
      onOpenUrl: vi.fn(async (handler) => {
        opened = handler
        return disposeOpen
      }),
      listenCustom: vi.fn(async (handler) => {
        custom = handler
        return disposeCustom
      }),
    }
    const handler = vi.fn().mockResolvedValue(true)

    const dispose = await registerDesktopOAuthDeepLinks(sources, handler)
    expect(handler).toHaveBeenCalledWith(`voxpery://auth/servers?code=${code}`)

    opened?.(['voxpery://auth/social?error=oauth_failed'])
    custom?.('voxpery://auth/social?error=oauth_failed')
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(3))

    dispose()
    expect(disposeOpen).toHaveBeenCalledTimes(1)
    expect(disposeCustom).toHaveBeenCalledTimes(1)
  })

  it('processes the process-wide current link once even when listeners are registered again', async () => {
    const url = `voxpery://auth/servers?code=${code}`
    const handler = vi.fn().mockResolvedValue(true)

    await registerDesktopOAuthDeepLinks(deepLinkSources([url]), handler)
    await registerDesktopOAuthDeepLinks(deepLinkSources([url]), handler)

    expect(handler).toHaveBeenCalledOnce()
  })

  it('does not replay a runtime link that the plugin also kept as the current link', async () => {
    const url = 'voxpery://auth/servers?error=oauth_failed'
    const handler = vi.fn().mockResolvedValue(true)
    const first = deepLinkSources([])
    await registerDesktopOAuthDeepLinks(first, handler)
    first.open([url])
    first.open([url])
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(2))

    await registerDesktopOAuthDeepLinks(deepLinkSources([url]), handler)

    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('ignores a replayed return link while a session is already signed in', async () => {
    const navigate = vi.fn()
    const onError = vi.fn()
    const onObservabilityEvent = vi.fn()
    const exchangeCode = vi.fn()
    const handler = createDesktopOAuthDeepLinkHandler({
      getCodeVerifier: () => null,
      clearCodeVerifier: vi.fn(),
      exchangeCode,
      setAuth: vi.fn(),
      navigate,
      isAuthenticated: () => true,
      onError,
      onObservabilityEvent,
    })

    expect(await handler(`voxpery://auth/servers?code=${code}`)).toBe(true)
    expect(await handler('voxpery://auth/servers?error=oauth_failed')).toBe(true)

    expect(exchangeCode).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(onObservabilityEvent).not.toHaveBeenCalled()
  })

  it('drains deep links received before the webview listener was ready', async () => {
    const pendingUrl = `voxpery://auth/servers?code=${code}`
    const sources: DesktopOAuthDeepLinkSources = {
      getCurrent: vi.fn().mockResolvedValue([]),
      getPending: vi.fn().mockResolvedValue([pendingUrl]),
      onOpenUrl: vi.fn().mockResolvedValue(vi.fn()),
      listenCustom: vi.fn().mockResolvedValue(vi.fn()),
    }
    const handler = vi.fn().mockResolvedValue(true)

    await registerDesktopOAuthDeepLinks(sources, handler)

    expect(handler).toHaveBeenCalledOnce()
    expect(handler).toHaveBeenCalledWith(pendingUrl)
  })
})

describe('desktop sign-in codes', () => {
  it('turns a pasted code or return link into the app return URL', () => {
    expect(desktopSignInCodeUrl(`  ${code.toUpperCase()} `)).toBe(`voxpery://auth/?code=${code}`)
    expect(desktopSignInCodeUrl(`voxpery://auth/servers?code=${code}`)).toBe(`voxpery://auth/servers?code=${code}`)
    for (const invalid of ['', 'abc', `${code}0`, `https://voxpery.com/?code=${code}`, 'voxpery://auth/servers?error=oauth_failed']) {
      expect(desktopSignInCodeUrl(invalid)).toBeNull()
    }
  })

  it('sends a valid code through the registered deep-link handler', async () => {
    const handler = vi.fn().mockResolvedValue(true)
    expect(await submitDesktopSignInCode(code)).toBe('unavailable')
    setDesktopSignInCodeHandler(handler)
    try {
      expect(await submitDesktopSignInCode('not-a-code')).toBe('invalid')
      expect(await submitDesktopSignInCode(code)).toBe('submitted')
      expect(handler).toHaveBeenCalledWith(`voxpery://auth/?code=${code}`)
    } finally {
      setDesktopSignInCodeHandler(null)
    }
  })
})

describe('desktop deep-link memory', () => {
  it('keeps no sign-in code in session storage', async () => {
    window.sessionStorage.clear()
    await registerDesktopOAuthDeepLinks(deepLinkSources([`voxpery://auth/servers?code=${code}`]), vi.fn().mockResolvedValue(true))
    const stored = window.sessionStorage.getItem('voxpery-desktop-seen-deep-links')
    expect(stored).toBeTruthy()
    expect(stored).not.toContain(code)
  })
})
