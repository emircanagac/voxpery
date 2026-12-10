import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from './auth'
import { getApiBase, type UserPublic } from '../api'

const mocks = vi.hoisted(() => ({
  session: vi.fn(), logout: vi.fn(async () => {}), desktop: vi.fn(() => false),
  getToken: vi.fn(), setToken: vi.fn(async () => {}), removeToken: vi.fn(async () => {}),
  getPending: vi.fn(async (): Promise<string[]> => []), setPending: vi.fn<(tokens: string[]) => Promise<void>>(async () => {}),
}))
vi.mock('../secureStorage', () => ({
  isTauri: mocks.desktop, getSecureToken: mocks.getToken,
  setSecureToken: mocks.setToken, removeSecureToken: mocks.removeToken,
  getPendingRevocations: mocks.getPending, setPendingRevocations: mocks.setPending,
}))
vi.mock('../api/auth', async (original) => {
  const actual = await original<typeof import('../api/auth')>()
  return { ...actual, authApi: { ...actual.authApi, getSession: mocks.session, logout: mocks.logout } }
})

const user: UserPublic = { id: 'u1', username: 'tester', email: 'tester@example.test', email_verified: true, status: 'online', dm_privacy: 'friends' }
const consent = {
  required: false, current_terms_version: '2026-10-23',
  current_privacy_notice_version: '2026-10-23', current_kvkk_notice_version: '2026-10-23',
}

describe('auth store persistence', () => {
  beforeEach(() => {
    mocks.desktop.mockReturnValue(false)
    useAuthStore.getState().clearSession()
    vi.clearAllMocks()
    mocks.session.mockReset()
    localStorage.clear()
    useAuthStore.setState({
      token: null,
      user: null,
      loggingOut: false,
      sessionState: 'idle', sessionError: null, legalConsent: null,
    })
  })

  it('coalesces concurrent startup calls into one server session snapshot', async () => {
    let finish!: (value: { user: typeof user; legal_consent: typeof consent }) => void
    mocks.session.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const first = useAuthStore.getState().restoreSession()
    const second = useAuthStore.getState().restoreSession()
    expect(first).toBe(second)
    expect(mocks.session).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().sessionState).toBe('loading')
    finish({ user, legal_consent: consent })
    await first
    expect(useAuthStore.getState()).toMatchObject({ user, legalConsent: consent, sessionState: 'ready', token: null })
    const saved = JSON.parse(localStorage.getItem('voxpery-auth')!)
    expect(saved.state).not.toHaveProperty('legalConsent')
    expect(saved.state).not.toHaveProperty('sessionState')
  })

  it('ignores persisted session validity and document flags on reload', async () => {
    localStorage.setItem('voxpery-auth', JSON.stringify({
      version: 3, state: { user, token: 'untrusted', legalConsent: consent, sessionState: 'ready' },
    }))
    await useAuthStore.persist.rehydrate()
    expect(useAuthStore.getState()).toMatchObject({
      user: { id: user.id, username: user.username, email: '' },
      token: null, legalConsent: null, sessionState: 'idle',
    })
  })

  it('stores only display hints and rewrites older entries without the email', async () => {
    localStorage.setItem('voxpery-auth', JSON.stringify({ version: 2, state: { user, token: null } }))
    await useAuthStore.persist.rehydrate()
    const migrated = JSON.parse(localStorage.getItem('voxpery-auth')!)
    expect(migrated.version).toBe(3)
    expect(migrated.state.user).toEqual({ id: user.id, username: user.username })

    useAuthStore.getState().setUser({ ...user, avatar_url: '/avatars/u1.png' })
    const saved = JSON.parse(localStorage.getItem('voxpery-auth')!)
    expect(saved.state.user).toEqual({ id: user.id, username: user.username, avatar_url: '/avatars/u1.png' })
    expect(JSON.stringify(saved)).not.toContain(user.email)
  })

  it('does not let a late previous-account response replace a new account', async () => {
    let finish!: (value: { user: typeof user; legal_consent: typeof consent }) => void
    mocks.session.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const old = useAuthStore.getState().restoreSession()
    const nextUser = { ...user, id: 'u2', username: 'another' }
    useAuthStore.getState().setAuth('next-token', nextUser)
    mocks.session.mockResolvedValueOnce({ user: nextUser, legal_consent: { ...consent, required: true } })
    await useAuthStore.getState().restoreSession()
    finish({ user, legal_consent: consent })
    await old
    expect(useAuthStore.getState()).toMatchObject({ user: nextUser, legalConsent: { required: true }, sessionState: 'ready' })
  })

  it('does not let a late bootstrap authentication error clear a newer session', async () => {
    let reject!: (error: Error) => void
    mocks.session.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
    const old = useAuthStore.getState().restoreSession()
    const nextUser = { ...user, id: 'u2' }
    useAuthStore.getState().setAuth('next-token', nextUser)
    mocks.session.mockResolvedValueOnce({ user: nextUser, legal_consent: consent })
    await useAuthStore.getState().restoreSession()
    reject(new Error('Authentication required'))
    await old
    expect(useAuthStore.getState()).toMatchObject({ user: nextUser, legalConsent: consent, sessionState: 'ready' })
  })

  it('does not restore a session after logout while startup is pending', async () => {
    let finish!: (value: { user: typeof user; legal_consent: typeof consent }) => void
    mocks.session.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = useAuthStore.getState().restoreSession()
    useAuthStore.getState().logout()
    finish({ user, legal_consent: consent })
    await pending
    expect(useAuthStore.getState()).toMatchObject({ user: null, legalConsent: null, sessionState: 'ready' })
  })

  it('keeps unavailable status distinct from consent and allows explicit retry', async () => {
    mocks.session.mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValueOnce({ user, legal_consent: consent })
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState()).toMatchObject({ sessionState: 'error', legalConsent: null })
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState()).toMatchObject({ sessionState: 'ready', legalConsent: consent })
  })

  it('clears stale profile hints for an expired cookie', async () => {
    useAuthStore.setState({ user })
    mocks.session.mockRejectedValueOnce(new Error('Authentication required (401)'))
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState()).toMatchObject({ sessionState: 'ready', user: null, token: null, legalConsent: null })
  })

  it('restores desktop credentials with the same combined session request', async () => {
    mocks.desktop.mockReturnValue(true)
    mocks.getToken.mockResolvedValue('secure-token')
    mocks.session.mockResolvedValue({ user, legal_consent: consent })
    await useAuthStore.getState().restoreSession()
    expect(mocks.session).toHaveBeenCalledWith('secure-token')
    expect(useAuthStore.getState()).toMatchObject({ token: 'secure-token', user, legalConsent: consent })
  })

  it('does not call the server when desktop has no secure token', async () => {
    mocks.desktop.mockReturnValue(true)
    mocks.getToken.mockResolvedValue(null)
    await useAuthStore.getState().restoreSession()
    expect(mocks.session).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({ user: null, sessionState: 'ready' })
  })

  it('surfaces a locked keyring and retries without treating it as signed out', async () => {
    mocks.desktop.mockReturnValue(true)
    mocks.getToken.mockRejectedValueOnce(new Error('SECURE_STORAGE_ERROR:Unlock the system keyring.'))
      .mockResolvedValueOnce('secure-token')
    mocks.session.mockResolvedValueOnce({ user, legal_consent: consent })
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState()).toMatchObject({ sessionState: 'error', sessionError: 'Unlock the system keyring.' })
    expect(mocks.session).not.toHaveBeenCalled()
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState()).toMatchObject({ sessionState: 'ready', user })
  })

  it('does not commit a desktop login whose credential could not be stored', async () => {
    mocks.desktop.mockReturnValue(true)
    mocks.setToken.mockRejectedValueOnce(new Error('SECURE_STORAGE_ERROR:Unlock the system keyring.'))
    await expect(useAuthStore.getState().setAuth('secret', user)).rejects.toThrow('SECURE_STORAGE_ERROR')
    expect(useAuthStore.getState()).toMatchObject({ token: null, user: null, sessionState: 'error' })
    expect(localStorage.getItem(`voxpery-desktop-logout-pending:${getApiBase()}`)).toBe('1')
  })

  it('leaves the session alone when a sign-out is pending on another server', async () => {
    mocks.desktop.mockReturnValue(true)
    localStorage.setItem('voxpery-desktop-logout-pending:https://other.example.test', '1')
    mocks.getToken.mockResolvedValueOnce('this-server-token')
    mocks.session.mockResolvedValueOnce({ user, legal_consent: consent })
    await useAuthStore.getState().restoreSession()
    expect(mocks.removeToken).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({ token: 'this-server-token', user })
    localStorage.removeItem('voxpery-desktop-logout-pending:https://other.example.test')
  })

  it('does not restore an undeleted token after a failed logout and restart', async () => {
    mocks.desktop.mockReturnValue(true)
    localStorage.setItem('voxpery-desktop-logout-pending', '1')
    mocks.getToken.mockResolvedValueOnce('old-token').mockResolvedValueOnce('old-token')
    mocks.removeToken.mockRejectedValueOnce(new Error('SECURE_STORAGE_ERROR:Unlock the system keyring.'))
    await useAuthStore.getState().restoreSession()
    expect(mocks.session).not.toHaveBeenCalled()
    expect(useAuthStore.getState().sessionState).toBe('error')
    expect(localStorage.getItem('voxpery-desktop-logout-pending')).toBe('1')
    await useAuthStore.getState().restoreSession()
    expect(mocks.logout).toHaveBeenCalledWith('old-token')
    expect(useAuthStore.getState()).toMatchObject({ token: null, user: null, sessionState: 'ready' })
    expect(localStorage.getItem('voxpery-desktop-logout-pending')).toBeNull()
  })

  it('completes desktop logout when the server cannot revoke and parks the token', async () => {
    mocks.desktop.mockReturnValue(true)
    useAuthStore.setState({ token: 'live-token', user, sessionState: 'ready' })
    mocks.logout.mockRejectedValueOnce(new Error('Could not revoke the session. Please try again.'))
    useAuthStore.getState().logout()
    await vi.waitFor(() => expect(useAuthStore.getState().loggingOut).toBe(false))
    expect(mocks.setPending).toHaveBeenCalledWith(['live-token'])
    expect(mocks.removeToken).toHaveBeenCalled()
    expect(localStorage.getItem('voxpery-desktop-logout-pending')).toBeNull()
    expect(useAuthStore.getState()).toMatchObject({ token: null, user: null, sessionState: 'ready', sessionError: null })
  })

  it('signs in after an unfinished logout even while revocation keeps failing', async () => {
    mocks.desktop.mockReturnValue(true)
    localStorage.setItem('voxpery-desktop-logout-pending', '1')
    mocks.getToken.mockResolvedValueOnce('old-token')
    mocks.logout.mockRejectedValueOnce(new Error('Could not revoke the session. Please try again.'))
    await useAuthStore.getState().setAuth('new-token', user)
    expect(mocks.setPending).toHaveBeenCalledWith(['old-token'])
    expect(mocks.setToken).toHaveBeenCalledWith('new-token')
    expect(localStorage.getItem('voxpery-desktop-logout-pending')).toBeNull()
    expect(useAuthStore.getState()).toMatchObject({ token: 'new-token', user })
  })

  it('retries parked revocations on desktop startup and keeps only failures', async () => {
    mocks.desktop.mockReturnValue(true)
    mocks.getToken.mockResolvedValue(null)
    mocks.getPending.mockResolvedValueOnce(['revoked-now', 'still-failing'])
    mocks.logout.mockImplementation(async (token?: string | null) => {
      if (token === 'still-failing') throw new Error('unavailable')
    })
    await useAuthStore.getState().restoreSession()
    await vi.waitFor(() => expect(mocks.setPending).toHaveBeenCalledWith(['still-failing']))
    expect(mocks.logout).toHaveBeenCalledWith('revoked-now')
    mocks.logout.mockReset()
    mocks.logout.mockImplementation(async () => {})
  })

  it('queues logout after an unfinished credential write and prevents late login', async () => {
    mocks.desktop.mockReturnValue(true)
    let finish!: () => void
    mocks.setToken.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    mocks.getToken.mockResolvedValueOnce('old-token')
    const login = useAuthStore.getState().setAuth('old-token', user)
    const cancelled = expect(login).rejects.toThrow('cancelled')
    await vi.waitFor(() => expect(mocks.setToken).toHaveBeenCalled())
    useAuthStore.getState().logout()
    finish()
    await cancelled
    await vi.waitFor(() => expect(useAuthStore.getState().loggingOut).toBe(false))
    expect(mocks.removeToken).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState()).toMatchObject({ token: null, user: null, sessionState: 'ready' })
  })

  it('ignores secure-storage reads that finish after logout', async () => {
    mocks.desktop.mockReturnValue(true)
    let finish!: (token: string) => void
    mocks.getToken.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = useAuthStore.getState().restoreSession()
    useAuthStore.getState().logout()
    finish('old-token')
    await pending
    expect(mocks.session).not.toHaveBeenCalled()
    expect(useAuthStore.getState()).toMatchObject({ user: null, token: null, legalConsent: null })
  })

  it('does not apply consent metadata to a different current identity', () => {
    useAuthStore.getState().setAuth('new-token', { ...user, id: 'u2' })
    useAuthStore.getState().setLegalConsent(consent, user.id, 'old-token')
    expect(useAuthStore.getState().legalConsent).toBeNull()
  })

  it('does not persist JWT token in localStorage on web', async () => {
    useAuthStore.getState().setAuth('secret-jwt-token', {
      id: 'u1',
      username: 'tester',
      email: 'tester@example.test',
      email_verified: true,
      status: 'online',
      dm_privacy: 'friends',
    })

    // persist middleware writes after state update
    await Promise.resolve()

    const raw = localStorage.getItem('voxpery-auth')
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw as string) as {
      state: { token: string | null; user: { username: string } | null }
      version: number
    }
    expect(parsed.state.token).toBeNull()
    expect(parsed.state.user?.username).toBe('tester')
  })
})
