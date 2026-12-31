import { expect, type Page, type Request, type Route } from '@playwright/test'
import type {
  BlockedUser,
  Channel,
  DmChannel,
  Friend,
  FriendRequest,
  AuditLogEntry,
  AutoModRule,
  MemberInfo,
  MessageWithAuthor,
  OwnershipOffer,
  OwnershipTransfer,
  RaidEventEntry,
  Server,
  ServerBanEntry,
  ServerInvitePreview,
  ServerInvites,
  ServerOnboardingGuide,
  ServerReportEntry,
  ServerRole,
  ServerRule,
  ServerTimeoutEntry,
  SystemFeatures,
  UserPublic,
} from '../src/api'
import type { GroupDmEvent } from '../src/api/groupDms'

const AUTH_STORAGE_KEY = 'voxpery-auth'
const ALL_PERMISSIONS = (1 << 13) - 1

export const TWO_STEP_APP_CODE = '482913'
export const TWO_STEP_CHALLENGE = 'a'.repeat(32)
const TWO_STEP_KEY = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'

export interface MockCoreState {
  authenticated: boolean
  legalConsentRequired: boolean
  /** Where the account is signed in (Settings > Security). */
  sessions: Array<Record<string, unknown> & { id: string, current: boolean }>
  /** Two-step sign-in: the app always shows `TWO_STEP_APP_CODE`. `recoveryCodes` holds the unused ones. */
  twoStep: { enabled: boolean, recoveryCodes: string[] }
  legalConsentAcknowledgementCount: number
  logoutRequestCount: number
  user: UserPublic
  features: SystemFeatures
  friends: Friend[]
  blockedUsers: BlockedUser[]
  incomingRequests: FriendRequest[]
  outgoingRequests: FriendRequest[]
  dmChannels: DmChannel[]
  /** Who joined and left the group of the test. */
  groupDmEvents?: GroupDmEvent[]
  dmMessagesByChannelId: Record<string, MessageWithAuthor[]>
  servers: Server[]
  inviteServersByCode: Record<string, Server>
  invitesByServerId: Record<string, ServerInvites>
  /** Servers offered to the signed-in user, and the open offer of a server they own. */
  ownershipOffers: OwnershipOffer[]
  ownershipTransferByServerId: Record<string, OwnershipTransfer | null>
  serverPermissionsByServerId: Record<string, number>
  channelsByServerId: Record<string, Channel[]>
  membersByServerId: Record<string, MemberInfo[]>
  serverRolesByServerId: Record<string, ServerRole[]>
  serverRulesByServerId: Record<string, ServerRule[]>
  onboardingGuideByServerId: Record<string, ServerOnboardingGuide>
  auditLogByServerId: Record<string, AuditLogEntry[]>
  reportEntriesByServerId: Record<string, ServerReportEntry[]>
  banEntriesByServerId: Record<string, ServerBanEntry[]>
  timeoutEntriesByServerId: Record<string, ServerTimeoutEntry[]>
  raidEventEntriesByServerId: Record<string, RaidEventEntry[]>
  autoModRulesByServerId: Record<string, AutoModRule[]>
  messagesByChannelId: Record<string, MessageWithAuthor[]>
  serverMessageSendDelayMs: number
  pinnedMessageIdsByChannelId: Record<string, string[]>
  serverUpdateCount: number
  /** What `GET /api/notifications/state` returns; read marks remove channels from it. */
  notificationState: {
    channels: Array<{ channel_id: string; server_id: string; unread_count: number; mention_count: number }>
    muted_server_ids: string[]
    muted_channel_ids: string[]
    muted_dm_channel_ids?: string[]
    mute_seconds_left?: Record<string, number>
    server_levels?: Record<string, 'all' | 'mentions' | 'none'>
    voice_join_channel_ids?: string[]
  }
  /** Channel ids in the order `POST /api/notifications/channels/:id/read` was called. */
  channelReadMarks: string[]
  serverJoinCount: number
  joinedInviteCodes: string[]
  onboardingUpdateCount: number
  emailVerificationRequestCount: number
  emailVerificationConfirmCountByToken: Record<string, number>
  emailVerificationRequestDelayMs: number
  /** An address change waiting for its confirmation link. */
  pendingEmail: string | null
  validEmailVerificationTokens: string[]
  forgotPasswordRequestCount: number
  resetPasswordRequestCount: number
  validPasswordResetTokens: string[]
  dataExportRequestCount: number
  lastDataExportPassword: string | null
  changePasswordRequestCount: number
  deleteAccountRequestCount: number
  lastDeleteAccountConfirm: string | null
}

const DEFAULT_FEATURES: SystemFeatures = {
  google_oauth_enabled: false,
  registration_mode: 'open',
  observability_enabled: false,
  email_delivery_enabled: false,
  email_verification_enabled: false,
  email_verification_required: false,
  password_reset_enabled: false,
}

export function buildFriends(count: number): Friend[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1
    return {
      id: `friend-${String(n).padStart(2, '0')}`,
      username: `Friend ${String(n).padStart(2, '0')}`,
      avatar_url: null,
      status: n % 3 === 0 ? 'dnd' : 'online',
    }
  })
}

export function buildRequests(count: number, direction: 'incoming' | 'outgoing'): FriendRequest[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + 1
    const label = `${direction === 'incoming' ? 'Request In' : 'Request Out'} ${String(n).padStart(2, '0')}`
    return {
      id: `${direction}-request-${String(n).padStart(2, '0')}`,
      requester_id: direction === 'incoming' ? `requester-${n}` : 'user-local',
      receiver_id: direction === 'incoming' ? 'user-local' : `receiver-${n}`,
      requester_username: direction === 'incoming' ? label : 'You',
      receiver_username: direction === 'incoming' ? 'You' : label,
      requester_avatar_url: null,
      receiver_avatar_url: null,
      mutual_server_name: null,
      status: 'pending',
      created_at: new Date(Date.UTC(2026, 0, n)).toISOString(),
    }
  })
}

export function buildCoreServer(overrides: Partial<Server> = {}): Server {
  return {
    id: 'server-core',
    name: 'Core Guild',
    icon_url: undefined,
    description: 'Mocked community for core UI smoke tests.',
    owner_id: 'user-local',
    invite_code: 'core-guild',
    ...overrides,
  }
}

export function buildInvitePreview(server: Server, memberCount = 8): ServerInvitePreview {
  return {
    id: server.id,
    name: server.name,
    icon_url: server.icon_url,
    description: server.description,
    invite_code: server.invite_code,
    member_count: memberCount,
  }
}

export function buildCoreChannels(serverId = 'server-core'): Channel[] {
  return [
    {
      id: `${serverId}-general`,
      server_id: serverId,
      name: 'general',
      description: 'General chat for the core smoke fixture.',
      channel_type: 'text',
      category: 'GENERAL',
      position: 0,
      my_permissions: ALL_PERMISSIONS,
    },
    {
      id: `${serverId}-announcements`,
      server_id: serverId,
      name: 'announcements',
      description: 'Read updates before chatting.',
      channel_type: 'text',
      category: 'GENERAL',
      position: 1,
      my_permissions: ALL_PERMISSIONS,
    },
    {
      id: `${serverId}-voice`,
      server_id: serverId,
      name: 'Voice Lounge',
      description: 'Voice room used by the smoke fixture.',
      channel_type: 'voice',
      category: 'VOICE',
      position: 2,
      my_permissions: ALL_PERMISSIONS,
    },
  ]
}

export function buildCoreMembers(): MemberInfo[] {
  return [
    {
      user_id: 'user-local',
      username: 'localuser',
      avatar_url: null,
      role: 'owner',
      status: 'online',
      role_color: '#93c5fd',
      roles: ['owner'],
    },
    {
      user_id: 'friend-01',
      username: 'Friend 01',
      avatar_url: null,
      role: 'member',
      status: 'online',
      role_color: null,
      roles: [],
    },
  ]
}

export function buildCoreRoles(): ServerRole[] {
  return [
    {
      id: 'role-everyone',
      name: 'everyone',
      color: null,
      position: 0,
      permissions: ALL_PERMISSIONS,
    },
    {
      id: 'role-mod',
      name: 'Moderator',
      color: '#8fb4ff',
      position: 1,
      permissions: ALL_PERMISSIONS,
    },
  ]
}

export function buildCoreRules(serverId = 'server-core'): ServerRule[] {
  return [
    {
      id: 'rule-01',
      server_id: serverId,
      rule_text: 'Be respectful to other members.',
      position: 0,
      created_at: new Date(Date.UTC(2026, 0, 2)).toISOString(),
    },
  ]
}

export function buildCoreOnboardingGuide(serverId = 'server-core'): ServerOnboardingGuide {
  return {
    server_id: serverId,
    enabled: true,
    title: 'Welcome to Core Guild',
    body: 'Pick a channel and say hello.',
    recommended_channel_ids: [`${serverId}-general`],
    starter_tasks: ['Introduce yourself'],
    updated_at: new Date(Date.UTC(2026, 0, 3)).toISOString(),
  }
}

export function buildCoreAuditLog(serverId = 'server-core'): AuditLogEntry[] {
  return [
    {
      id: 'audit-01',
      at: new Date(Date.UTC(2026, 0, 4, 10)).toISOString(),
      actor_id: 'user-local',
      server_id: serverId,
      action: 'server_update',
      resource_type: 'server',
      resource_id: serverId,
      channel_id: null,
      reason: null,
      details: { name: 'Core Guild' },
      actor_username: 'localuser',
      resource_username: null,
      channel_name: null,
    },
  ]
}

export function buildCoreReports(serverId = 'server-core'): ServerReportEntry[] {
  return [
    {
      id: 'report-01',
      server_id: serverId,
      reporter_user_id: 'user-local',
      reporter_username: 'localuser',
      reported_user_id: 'friend-01',
      reported_username: 'Friend 01',
      channel_id: `${serverId}-general`,
      channel_name: 'general',
      message_id: 'reported-message-01',
      message_excerpt: 'Suspicious message excerpt',
      reason: 'spam',
      details: 'Mock report details',
      status: 'open',
      created_at: new Date(Date.UTC(2026, 0, 5, 10)).toISOString(),
      resolved_at: null,
      resolved_by: null,
      resolved_by_username: null,
    },
  ]
}

export function buildCoreBans(): ServerBanEntry[] {
  return [
    {
      user_id: 'banned-user-01',
      banned_by: 'user-local',
      reason: 'Mock ban reason',
      created_at: new Date(Date.UTC(2026, 0, 6, 10)).toISOString(),
      username: 'Banned User',
      banned_by_username: 'localuser',
    },
  ]
}

export function buildServerMessage(
  channelId: string,
  content: string,
  overrides: Partial<MessageWithAuthor> = {},
): MessageWithAuthor {
  return {
    id: `message-${channelId}-${Math.random().toString(36).slice(2, 8)}`,
    channel_id: channelId,
    content,
    attachments: [],
    reactions: [],
    edited_at: null,
    created_at: new Date(Date.UTC(2026, 0, 15, 10, 0, 0)).toISOString(),
    author: {
      user_id: 'friend-01',
      username: 'Friend 01',
      avatar_url: undefined,
      role_color: null,
    },
    ...overrides,
  }
}

export function createMockCoreState(overrides: Partial<MockCoreState> = {}): MockCoreState {
  const user: UserPublic = {
    id: 'user-local',
    username: 'localuser',
    email: 'localuser@example.test',
    email_verified: true,
    avatar_url: undefined,
    status: 'online',
    dm_privacy: 'friends',
    google_connected: false,
    has_password: true,
    username_changed_at: null,
  }

  return {
    authenticated: true,
    legalConsentRequired: false,
    sessions: [{
      id: '00000000-0000-4000-8000-00000000a001', client: 'chrome', platform: 'windows', current: true, active: true,
      created_at: '2026-09-28T09:00:00Z', last_used_at: '2026-10-20T09:00:00Z',
    }],
    twoStep: { enabled: false, recoveryCodes: [] },
    legalConsentAcknowledgementCount: 0,
    logoutRequestCount: 0,
    user,
    features: DEFAULT_FEATURES,
    friends: buildFriends(24),
    blockedUsers: [],
    incomingRequests: buildRequests(10, 'incoming'),
    outgoingRequests: buildRequests(8, 'outgoing'),
    dmChannels: [],
    dmMessagesByChannelId: {},
    servers: [],
    inviteServersByCode: {},
    invitesByServerId: {},
    ownershipOffers: [],
    ownershipTransferByServerId: {},
    serverPermissionsByServerId: {},
    channelsByServerId: {},
    membersByServerId: {},
    serverRolesByServerId: {},
    serverRulesByServerId: {},
    onboardingGuideByServerId: {},
    auditLogByServerId: {},
    reportEntriesByServerId: {},
    banEntriesByServerId: {},
    timeoutEntriesByServerId: {},
    raidEventEntriesByServerId: {},
    autoModRulesByServerId: {},
    messagesByChannelId: {},
    serverMessageSendDelayMs: 0,
    pinnedMessageIdsByChannelId: {},
    serverUpdateCount: 0,
    notificationState: { channels: [], muted_server_ids: [], muted_channel_ids: [] },
    channelReadMarks: [],
    serverJoinCount: 0,
    joinedInviteCodes: [],
    onboardingUpdateCount: 0,
    emailVerificationRequestCount: 0,
    emailVerificationConfirmCountByToken: {},
    emailVerificationRequestDelayMs: 0,
    pendingEmail: null,
    validEmailVerificationTokens: ['valid-email-token'],
    forgotPasswordRequestCount: 0,
    resetPasswordRequestCount: 0,
    validPasswordResetTokens: ['valid-reset-token'],
    dataExportRequestCount: 0,
    lastDataExportPassword: null,
    changePasswordRequestCount: 0,
    deleteAccountRequestCount: 0,
    lastDeleteAccountConfirm: null,
    ...overrides,
  }
}

export async function installMockCoreApi(page: Page, state: MockCoreState = createMockCoreState()) {
  await page.addInitScript(
    ({ authStorageKey, authenticated, user }) => {
      if (authenticated) {
        window.localStorage.setItem(
          authStorageKey,
          JSON.stringify({
            state: { token: null, user },
            version: 2,
          }),
        )
      } else {
        window.localStorage.removeItem(authStorageKey)
      }
      window.localStorage.removeItem('voxpery-hidden-dm-peers')
      window.sessionStorage.clear()

      const permissionStatus = {
        state: 'granted',
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() { return true },
      }
      Object.defineProperty(navigator, 'permissions', {
        configurable: true,
        value: {
          query: async () => permissionStatus,
        },
      })
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getSupportedConstraints: () => ({}),
          enumerateDevices: async () => [
            {
              deviceId: 'mock-microphone',
              groupId: 'mock-audio',
              kind: 'audioinput',
              label: 'Mock Microphone',
            },
            {
              deviceId: 'mock-speaker',
              groupId: 'mock-audio',
              kind: 'audiooutput',
              label: 'Mock Speaker',
            },
          ],
          getUserMedia: async () => {
            throw new DOMException('Mock microphone unavailable in smoke tests.', 'NotAllowedError')
          },
          addEventListener() {},
          removeEventListener() {},
        },
      })

      class MockWebSocket extends EventTarget {
        static CONNECTING = 0
        static OPEN = 1
        static CLOSING = 2
        static CLOSED = 3

        readyState = MockWebSocket.CONNECTING
        onopen: ((event: Event) => void) | null = null
        onclose: ((event: CloseEvent) => void) | null = null
        onmessage: ((event: MessageEvent) => void) | null = null
        onerror: ((event: Event) => void) | null = null

        constructor() {
          super()
          // Lets specs push server events through `onmessage`.
          ;(window as unknown as { __mockSockets?: MockWebSocket[] }).__mockSockets ??= []
          ;(window as unknown as { __mockSockets: MockWebSocket[] }).__mockSockets.push(this)
          window.setTimeout(() => {
            // Specs set `__mockSocketOffline` to make every new connection fail like a server that is down.
            if ((window as unknown as { __mockSocketOffline?: boolean }).__mockSocketOffline) {
              this.readyState = MockWebSocket.CLOSED
              const closed = new CloseEvent('close', { code: 1006, reason: 'mock offline' })
              this.onclose?.(closed)
              this.dispatchEvent(closed)
              return
            }
            this.readyState = MockWebSocket.OPEN
            const event = new Event('open')
            this.onopen?.(event)
            this.dispatchEvent(event)
          }, 0)
        }

        send() {}

        close() {
          this.readyState = MockWebSocket.CLOSED
          const event = new CloseEvent('close', { code: 1000, reason: 'mock closed' })
          this.onclose?.(event)
          this.dispatchEvent(event)
        }
      }

      Object.defineProperty(window, 'WebSocket', {
        configurable: true,
        writable: true,
        value: MockWebSocket,
      })
    },
    { authStorageKey: AUTH_STORAGE_KEY, authenticated: state.authenticated, user: state.user },
  )

  await page.route('http://localhost:3001/**', async (route) => {
    await handleMockApiRoute(route, state)
  })
}

async function handleMockApiRoute(route: Route, state: MockCoreState) {
  const request = route.request()
  const url = new URL(request.url())
  const method = request.method()
  const pathname = url.pathname

  if (pathname === '/health') {
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' })
    return
  }

  if (pathname === '/api/system/features' && method === 'GET') {
    await json(route, state.features)
    return
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    if (!state.authenticated) {
      await json(route, { error: 'Authentication required' }, 401)
      return
    }
    await json(route, state.user)
    return
  }

  if (pathname === '/api/auth/session' && method === 'GET') {
    if (!state.authenticated) {
      await json(route, { error: 'Authentication required' }, 401)
      return
    }
    await json(route, {
      user: state.user,
      legal_consent: {
        required: state.legalConsentRequired,
        terms_required: false,
        privacy_notice_required: state.legalConsentRequired,
        kvkk_notice_required: state.legalConsentRequired,
        current_terms_version: '2026-10-23',
        current_privacy_notice_version: '2026-10-23',
        current_kvkk_notice_version: '2026-10-23',
      },
    })
    return
  }

  if ((pathname === '/api/auth/legal-consent' || pathname === '/api/auth/legal-documents') && method === 'GET') {
    await json(route, {
      required: state.legalConsentRequired,
      terms_required: false,
      privacy_notice_required: state.legalConsentRequired,
      kvkk_notice_required: state.legalConsentRequired,
      current_terms_version: '2026-10-23',
      current_privacy_notice_version: '2026-10-23',
      current_kvkk_notice_version: '2026-10-23',
    })
    return
  }

  if (pathname === '/api/auth/legal-consent' && method === 'POST') {
    const body = parseJsonBody<Record<string, unknown>>(request)
    const current = body.terms_accepted === true
      && body.terms_version === '2026-10-23'
      && body.privacy_notice_acknowledged === true
      && body.privacy_notice_version === '2026-10-23'
      && body.kvkk_notice_acknowledged === true
      && body.kvkk_notice_version === '2026-10-23'
    if (!current) {
      await json(route, { error: 'All current legal documents must be acknowledged' }, 400)
      return
    }
    if (state.legalConsentRequired) state.legalConsentAcknowledgementCount += 1
    state.legalConsentRequired = false
    await json(route, {
      required: false,
      current_terms_version: '2026-10-23',
      current_privacy_notice_version: '2026-10-23',
      current_kvkk_notice_version: '2026-10-23',
    })
    return
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    state.logoutRequestCount += 1
    state.authenticated = false
    await json(route, {})
    return
  }

  if (pathname === '/api/auth/data-export' && method === 'POST') {
    state.dataExportRequestCount += 1
    const body = parseJsonBody<{ password?: string }>(request)
    state.lastDataExportPassword = body.password ?? null
    await route.fulfill({
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': 'attachment; filename="voxpery-data-export-2026-01-15.zip"',
        'cache-control': 'no-store',
      },
      body: 'mock protected ZIP archive',
    })
    return
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    if (state.twoStep.enabled) {
      await json(route, { error: 'This account uses two-step sign-in. Update Voxpery to enter your code.', code: 'TWO_STEP_REQUIRED', challenge: TWO_STEP_CHALLENGE }, 403)
      return
    }
    state.authenticated = true
    await json(route, { token: 'token', user: state.user })
    return
  }

  if (pathname === '/api/auth/login/two-step' && method === 'POST') {
    const { challenge, code } = parseJsonBody<{ challenge: string, code: string }>(request)
    if (challenge !== TWO_STEP_CHALLENGE) {
      await json(route, { error: 'This sign-in is no longer valid. Please sign in again.', code: 'TWO_STEP_EXPIRED' }, 403)
    } else if (code !== TWO_STEP_APP_CODE && !state.twoStep.recoveryCodes.includes(code)) {
      await json(route, { error: 'This code is wrong or was already used. Enter the newest one from your app.' }, 403)
    } else {
      state.twoStep.recoveryCodes = state.twoStep.recoveryCodes.filter((unused) => unused !== code)
      state.authenticated = true
      await json(route, { token: 'token', user: state.user })
    }
    return
  }

  if (pathname === '/api/auth/two-step' && method === 'GET') {
    await json(route, { enabled: state.twoStep.enabled, recovery_codes_left: state.twoStep.recoveryCodes.length })
    return
  }

  if (pathname === '/api/auth/two-step/setup' && method === 'POST') {
    await json(route, { key: TWO_STEP_KEY, uri: `otpauth://totp/Voxpery:${state.user.username}?secret=${TWO_STEP_KEY}&issuer=Voxpery&algorithm=SHA1&digits=6&period=30` })
    return
  }

  if (pathname.startsWith('/api/auth/two-step/') && method === 'POST') {
    const { code, password } = parseJsonBody<{ code: string, password?: string }>(request)
    if (password !== 'correct-password') {
      await json(route, { error: 'Current password is incorrect' }, 403)
    } else if (code !== TWO_STEP_APP_CODE) {
      await json(route, { error: 'This code is wrong or was already used. Enter the newest one from your app.' }, 403)
    } else if (pathname.endsWith('/disable')) {
      state.twoStep = { enabled: false, recoveryCodes: [] }
      await route.fulfill({ status: 204 })
    } else {
      const round = state.twoStep.enabled ? 'n' : 'a'
      state.twoStep = { enabled: true, recoveryCodes: Array.from({ length: 10 }, (_, index) => `4kf7-m2${round}${'bcdefghjkm'[index]}`) }
      await json(route, { recovery_codes: state.twoStep.recoveryCodes })
    }
    return
  }

  if (pathname === '/api/auth/sessions' && method === 'GET') {
    await json(route, { sessions: state.sessions })
    return
  }

  if (pathname.startsWith('/api/auth/sessions') && method === 'DELETE') {
    const id = pathname.split('/')[4]
    const before = state.sessions.length
    state.sessions = state.sessions.filter((session) => session.current || (!!id && session.id !== id))
    await (id ? route.fulfill({ status: 204 }) : json(route, { signed_out: before - state.sessions.length }))
    return
  }

  if (pathname === '/api/auth/change-password' && method === 'POST') {
    state.changePasswordRequestCount += 1
    await json(route, { message: 'Password changed successfully.' })
    return
  }

  if (pathname === '/api/auth/account' && method === 'DELETE') {
    state.deleteAccountRequestCount += 1
    const body = parseJsonBody<{ confirm?: string }>(request)
    state.lastDeleteAccountConfirm = body.confirm ?? null
    if (body.confirm !== 'DELETE') {
      await json(route, { error: 'Invalid confirmation text' }, 400)
      return
    }
    await json(route, { message: 'Account deleted.' })
    return
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    await json(route, {})
    return
  }

  if (pathname === '/api/auth/forgot-password' && method === 'POST') {
    state.forgotPasswordRequestCount += 1
    await json(route, { message: 'If that email exists, a reset link has been sent.' })
    return
  }

  if (pathname === '/api/auth/reset-password' && method === 'POST') {
    state.resetPasswordRequestCount += 1
    const body = parseJsonBody<{ token?: string; new_password?: string }>(request)
    if (!body.token || !state.validPasswordResetTokens.includes(body.token)) {
      await json(route, { error: 'Invalid password reset token' }, 400)
      return
    }
    await json(route, { message: 'Password reset successful. You can now sign in.' })
    return
  }

  if (pathname === '/api/auth/email/request-verification' && method === 'POST') {
    state.emailVerificationRequestCount += 1
    if (state.emailVerificationRequestDelayMs > 0) {
      await delay(state.emailVerificationRequestDelayMs)
    }
    const body = parseJsonBody<{ email?: string; current_password?: string }>(request)
    const nextEmail = body.email?.trim().toLowerCase()
    // Like the server: another address needs the current password and only applies once
    // its confirmation link is opened.
    if (nextEmail && nextEmail !== state.user.email.toLowerCase()) {
      if (!body.current_password) {
        await json(route, { error: 'Enter your current password to change your email address' }, 400)
        return
      }
      state.pendingEmail = nextEmail
    }
    await json(route, state.user)
    return
  }

  if (pathname === '/api/auth/email/confirm' && method === 'POST') {
    const body = parseJsonBody<{ token?: string }>(request)
    const token = body.token?.trim() ?? ''
    state.emailVerificationConfirmCountByToken[token] =
      (state.emailVerificationConfirmCountByToken[token] ?? 0) + 1

    if (!state.validEmailVerificationTokens.includes(token)) {
      await json(route, { error: 'Invalid email verification token' }, 400)
      return
    }

    state.user = {
      ...state.user,
      email_verified: true,
    }
    await json(route, { message: 'Your email address has been verified.' })
    return
  }

  if (pathname === '/api/notifications/state' && method === 'GET') {
    await json(route, state.notificationState)
    return
  }

  const channelReadMatch = pathname.match(/^\/api\/notifications\/channels\/([^/]+)\/read$/)
  if (channelReadMatch && method === 'POST') {
    const channelId = decodeURIComponent(channelReadMatch[1] ?? '')
    state.channelReadMarks = [...state.channelReadMarks, channelId]
    state.notificationState = {
      ...state.notificationState,
      channels: state.notificationState.channels.filter((entry) => entry.channel_id !== channelId),
    }
    await json(route, { channel_id: channelId, last_read_at: new Date().toISOString() })
    return
  }

  // "Mark unread": like the server, counts the messages of others from the chosen one on.
  const channelUnreadMatch = pathname.match(/^\/api\/notifications\/channels\/([^/]+)\/unread$/)
  if (channelUnreadMatch && method === 'POST') {
    const channelId = decodeURIComponent(channelUnreadMatch[1] ?? '')
    const body = parseJsonBody<{ message_id?: string }>(request)
    const messages = state.messagesByChannelId[channelId] ?? []
    const index = messages.findIndex((message) => message.id === body.message_id)
    if (index < 0) {
      await json(route, { error: 'Message not found' }, 404)
      return
    }
    const unreadCount = messages.slice(index).filter((message) => message.author?.user_id !== state.user.id).length
    state.notificationState = {
      ...state.notificationState,
      channels: [
        ...state.notificationState.channels.filter((entry) => entry.channel_id !== channelId),
        { channel_id: channelId, server_id: messages[index].server_id ?? '', unread_count: unreadCount, mention_count: 0 },
      ],
    }
    await json(route, { channel_id: channelId, last_read_at: messages[index].created_at, unread_count: unreadCount })
    return
  }

  if (pathname === '/api/notifications/mutes' && method === 'PUT') {
    const body = parseJsonBody<{ server_ids?: string[]; channel_ids?: string[]; dm_channel_ids?: string[]; muted?: boolean; minutes?: number | null }>(request)
    const update = (current: string[], ids: string[] = []) => [...current.filter((id) => !ids.includes(id)), ...(body.muted ? ids : [])]
    const { channels, ...choices } = { muted_dm_channel_ids: [], mute_seconds_left: {}, server_levels: {}, ...state.notificationState }
    const changed = [...body.server_ids ?? [], ...body.channel_ids ?? [], ...body.dm_channel_ids ?? []]
    const secondsLeft = Object.fromEntries(Object.entries(choices.mute_seconds_left).filter(([id]) => !changed.includes(id)))
    if (body.muted && body.minutes) for (const id of changed) secondsLeft[id] = body.minutes * 60
    const next = {
      ...choices,
      muted_server_ids: update(choices.muted_server_ids, body.server_ids),
      muted_channel_ids: update(choices.muted_channel_ids, body.channel_ids),
      muted_dm_channel_ids: update(choices.muted_dm_channel_ids, body.dm_channel_ids),
      mute_seconds_left: secondsLeft,
    }
    state.notificationState = { channels, ...next }
    await json(route, next)
    return
  }

  const serverNotificationMatch = pathname.match(/^\/api\/notifications\/servers\/([^/]+)\/(level|read)$/)
  if (serverNotificationMatch) {
    const serverId = decodeURIComponent(serverNotificationMatch[1] ?? '')
    const { channels, ...choices } = { muted_dm_channel_ids: [], mute_seconds_left: {}, server_levels: {}, ...state.notificationState }
    if (serverNotificationMatch[2] === 'read') {
      const read = channels.filter((entry) => entry.server_id === serverId).map((entry) => entry.channel_id)
      state.notificationState = { ...choices, channels: channels.filter((entry) => entry.server_id !== serverId) }
      await json(route, { channel_ids: read })
      return
    }
    const { level } = parseJsonBody<{ level: 'all' | 'mentions' | 'none' | null }>(request)
    const levels = Object.fromEntries(Object.entries(choices.server_levels).filter(([id]) => id !== serverId))
    if (level) levels[serverId] = level
    const next = { ...choices, server_levels: levels }
    state.notificationState = { channels, ...next }
    await json(route, next)
    return
  }

  const voiceJoinsMatch = pathname.match(/^\/api\/notifications\/channels\/([^/]+)\/joins$/)
  if (voiceJoinsMatch && method === 'PUT') {
    const channelId = decodeURIComponent(voiceJoinsMatch[1] ?? '')
    const { notify } = parseJsonBody<{ notify?: boolean }>(request)
    const { channels, ...choices } = { muted_dm_channel_ids: [], mute_seconds_left: {}, server_levels: {}, voice_join_channel_ids: [], ...state.notificationState }
    const others = choices.voice_join_channel_ids.filter((id) => id !== channelId)
    const next = { ...choices, voice_join_channel_ids: notify ? [...others, channelId] : others }
    state.notificationState = { channels, ...next }
    await json(route, next)
    return
  }

  if (pathname === '/api/servers' && method === 'GET') {
    await json(route, state.servers)
    return
  }

  if (pathname === '/api/servers' && method === 'POST') {
    const body = parseJsonBody<{ name?: string; description?: string }>(request)
    const id = `server-created-${state.servers.length + 1}`
    const server = buildCoreServer({ id, name: body.name ?? '', description: body.description ?? null, invite_code: id })
    state.servers = [...state.servers, server]
    state.channelsByServerId[id] = buildCoreChannels(id)
    state.membersByServerId[id] = buildCoreMembers()
    await json(route, server)
    return
  }

  const inviteRulesMatch = pathname.match(/^\/api\/servers\/invite\/([^/]+)\/rules$/)
  if (inviteRulesMatch && method === 'GET') {
    const server = findInviteServer(state, decodeURIComponent(inviteRulesMatch[1] ?? ''))
    if (!server) {
      await json(route, { error: 'Invalid invite code' }, 404)
      return
    }
    await json(route, getServerRules(state, server.id))
    return
  }

  const invitePreviewMatch = pathname.match(/^\/api\/servers\/invite\/([^/]+)$/)
  if (invitePreviewMatch && method === 'GET') {
    const inviteCode = decodeURIComponent(invitePreviewMatch[1] ?? '')
    const server = findInviteServer(state, inviteCode)
    if (!server) {
      await json(route, { error: 'Invalid invite code' }, 404)
      return
    }
    await json(route, buildInvitePreview(server, (state.membersByServerId[server.id] ?? buildCoreMembers()).length))
    return
  }

  const inviteRotateMatch = pathname.match(/^\/api\/servers\/([^/]+)\/invite\/rotate$/)
  if (inviteRotateMatch && method === 'POST') {
    const target = state.servers.find((item) => item.id === inviteRotateMatch[1])
    if (!target) {
      await json(route, { error: 'Server not found' }, 404)
      return
    }
    const rotated = { ...target, invite_code: `${target.invite_code}-rotated` }
    state.servers = state.servers.map((item) => (item.id === rotated.id ? rotated : item))
    await json(route, rotated)
    return
  }

  const invitesMatch = pathname.match(/^\/api\/servers\/([^/]+)\/invites(?:\/([^/]+))?$/)
  if (invitesMatch) {
    const list = state.invitesByServerId[invitesMatch[1]] ??= { invite_uses: 0, invites: [] }
    if (method === 'POST') {
      const body = parseJsonBody<{ expires_in_minutes?: number | null; max_uses?: number | null }>(request)
      const invite = {
        code: `limited-${list.invites.length + 1}`,
        created_at: new Date().toISOString(),
        expires_at: body.expires_in_minutes ? new Date(Date.now() + body.expires_in_minutes * 60_000).toISOString() : null,
        max_uses: body.max_uses ?? null,
        uses: 0,
      }
      list.invites = [invite, ...list.invites]
      await json(route, invite)
      return
    }
    if (method === 'DELETE') list.invites = list.invites.filter((invite) => invite.code !== invitesMatch[2])
    await json(route, list)
    return
  }

  if (pathname === '/api/servers/ownership-offers') {
    await json(route, state.ownershipOffers)
    return
  }

  const ownershipMatch = pathname.match(/^\/api\/servers\/([^/]+)\/ownership-transfer(\/accept)?$/)
  if (ownershipMatch) {
    const serverId = ownershipMatch[1]
    if (method === 'POST' && !ownershipMatch[2]) {
      const body = parseJsonBody<{ user_id?: string; password?: string }>(request)
      if (body.password !== 'correct-password') {
        await json(route, { error: 'Current password is incorrect' }, 403)
        return
      }
      const target = state.membersByServerId[serverId]?.find((member) => member.user_id === body.user_id)
      state.ownershipTransferByServerId[serverId] = {
        to_user_id: target?.user_id ?? '',
        to_username: target?.username ?? '',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      }
    } else if (method !== 'GET') {
      state.ownershipTransferByServerId[serverId] = null
      state.ownershipOffers = state.ownershipOffers.filter((offer) => offer.server_id !== serverId)
    }
    await json(route, state.ownershipTransferByServerId[serverId] ?? null)
    return
  }

  if (pathname === '/api/servers/join' && method === 'POST') {
    const body = parseJsonBody<{ invite_code?: string }>(request)
    const inviteCode = body.invite_code?.trim() ?? ''
    const server = findInviteServer(state, inviteCode)
    if (!server) {
      await json(route, { error: 'Invalid invite code' }, 404)
      return
    }
    if (!state.servers.some((item) => item.id === server.id)) {
      state.servers = [...state.servers, server]
    }
    state.channelsByServerId[server.id] = state.channelsByServerId[server.id] ?? buildCoreChannels(server.id)
    state.membersByServerId[server.id] = state.membersByServerId[server.id] ?? buildCoreMembers()
    state.serverJoinCount += 1
    state.joinedInviteCodes = [...state.joinedInviteCodes, inviteCode]
    await json(route, server)
    return
  }

  const serverDetailMatch = pathname.match(/^\/api\/servers\/([^/]+)$/)
  if (serverDetailMatch && method === 'GET') {
    const serverId = serverDetailMatch[1]
    const server = state.servers.find((item) => item.id === serverId)
    if (!server) {
      await json(route, { error: 'Server not found' }, 404)
      return
    }
    await json(route, {
      ...server,
      my_permissions: state.serverPermissionsByServerId[serverId] ?? ALL_PERMISSIONS,
      members: state.membersByServerId[serverId] ?? buildCoreMembers(),
    })
    return
  }

  if (serverDetailMatch && method === 'PATCH') {
    const serverId = serverDetailMatch[1]
    const body = parseJsonBody<{ name?: string; description?: string; icon_url?: string; clear_icon?: boolean }>(request)
    const current = state.servers.find((item) => item.id === serverId)
    if (!current) {
      await json(route, { error: 'Server not found' }, 404)
      return
    }
    const updated: Server = {
      ...current,
      name: body.name?.trim() || current.name,
      description: body.description ?? current.description,
      icon_url: body.clear_icon ? undefined : (body.icon_url ?? current.icon_url),
    }
    state.servers = state.servers.map((server) => (server.id === serverId ? updated : server))
    state.serverUpdateCount += 1
    await json(route, updated)
    return
  }

  const serverChannelsMatch = pathname.match(/^\/api\/servers\/([^/]+)\/channels$/)
  if (serverChannelsMatch && method === 'GET') {
    await json(route, state.channelsByServerId[serverChannelsMatch[1]] ?? [])
    return
  }

  const channelMembersMatch = pathname.match(/^\/api\/servers\/([^/]+)\/channels\/([^/]+)\/members$/)
  if (channelMembersMatch && method === 'GET') {
    await json(route, state.membersByServerId[channelMembersMatch[1]] ?? buildCoreMembers())
    return
  }

  const categoriesMatch = pathname.match(/^\/api\/channels\/server\/([^/]+)\/categories$/)
  if (categoriesMatch && method === 'GET') {
    const categories = Array.from(
      new Set(
        (state.channelsByServerId[categoriesMatch[1]] ?? [])
          .map((channel) => channel.category?.trim())
          .filter((category): category is string => !!category),
      ),
    ).map((name) => ({ name }))
    await json(route, categories)
    return
  }

  if (pathname === '/api/channels' && method === 'POST') {
    const body = parseJsonBody<{
      server_id?: string
      name?: string
      description?: string
      channel_type?: 'text' | 'voice'
      category?: string
    }>(request)
    const serverId = body.server_id ?? state.servers[0]?.id ?? 'server-core'
    const existing = state.channelsByServerId[serverId] ?? []
    const name = body.name?.trim() || 'new-channel'
    const channel: Channel = {
      id: `${serverId}-${slugifyChannelName(name)}-${Date.now()}`,
      server_id: serverId,
      name,
      description: body.description?.trim() || null,
      channel_type: body.channel_type === 'voice' ? 'voice' : 'text',
      category: body.category?.trim() || 'GENERAL',
      position: existing.length,
      my_permissions: ALL_PERMISSIONS,
    }
    state.channelsByServerId[serverId] = [...existing, channel]
    state.messagesByChannelId[channel.id] = state.messagesByChannelId[channel.id] ?? []
    await json(route, channel)
    return
  }

  if (pathname === '/api/webrtc/turn-credentials' && method === 'GET') {
    await json(route, { urls: [] })
    return
  }

  const rolesMatch = pathname.match(/^\/api\/servers\/([^/]+)\/roles$/)
  if (rolesMatch && method === 'GET') {
    await json(route, getServerRoles(state, rolesMatch[1]))
    return
  }

  if (rolesMatch && method === 'POST') {
    const serverId = rolesMatch[1]
    const body = parseJsonBody<{ name?: string; permissions?: number; color?: string | null }>(request)
    const current = getServerRoles(state, serverId)
    const role: ServerRole = {
      id: `role-${Date.now()}`,
      name: body.name?.trim() || 'New role',
      color: body.color ?? null,
      permissions: typeof body.permissions === 'number' ? body.permissions : 0,
      position: current.length,
    }
    state.serverRolesByServerId[serverId] = [...current, role]
    await json(route, role)
    return
  }

  const roleReorderMatch = pathname.match(/^\/api\/servers\/([^/]+)\/roles\/reorder$/)
  if (roleReorderMatch && method === 'PATCH') {
    const serverId = roleReorderMatch[1]
    const body = parseJsonBody<{ role_ids?: string[] }>(request)
    const order = body.role_ids ?? []
    const roles = getServerRoles(state, serverId)
    state.serverRolesByServerId[serverId] = [...roles].sort((a, b) => {
      const ai = order.indexOf(a.id)
      const bi = order.indexOf(b.id)
      return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi)
    }).map((role, index) => ({ ...role, position: index }))
    await json(route, {})
    return
  }

  const roleItemMatch = pathname.match(/^\/api\/servers\/([^/]+)\/roles\/([^/]+)$/)
  if (roleItemMatch && method === 'PATCH') {
    const serverId = roleItemMatch[1]
    const roleId = roleItemMatch[2]
    const body = parseJsonBody<{ name?: string; permissions?: number; color?: string | null }>(request)
    const roles = getServerRoles(state, serverId)
    const updated = roles.map((role) => role.id === roleId
      ? {
        ...role,
        name: body.name?.trim() || role.name,
        permissions: typeof body.permissions === 'number' ? body.permissions : role.permissions,
        color: body.color === '' ? null : (body.color ?? role.color),
      }
      : role)
    state.serverRolesByServerId[serverId] = updated
    await json(route, updated.find((role) => role.id === roleId) ?? null)
    return
  }

  if (roleItemMatch && method === 'DELETE') {
    const serverId = roleItemMatch[1]
    const roleId = roleItemMatch[2]
    state.serverRolesByServerId[serverId] = getServerRoles(state, serverId).filter((role) => role.id !== roleId)
    await json(route, {})
    return
  }

  const rulesMatch = pathname.match(/^\/api\/servers\/([^/]+)\/rules$/)
  if (rulesMatch && method === 'GET') {
    await json(route, getServerRules(state, rulesMatch[1]))
    return
  }

  if (rulesMatch && method === 'POST') {
    const serverId = rulesMatch[1]
    const body = parseJsonBody<{ rule_text?: string }>(request)
    const current = getServerRules(state, serverId)
    const rule: ServerRule = {
      id: `rule-${Date.now()}`,
      server_id: serverId,
      rule_text: body.rule_text?.trim() || 'New rule',
      position: current.length,
      created_at: new Date().toISOString(),
    }
    state.serverRulesByServerId[serverId] = [...current, rule]
    await json(route, rule)
    return
  }

  const ruleItemMatch = pathname.match(/^\/api\/servers\/([^/]+)\/rules\/([^/]+)$/)
  if (ruleItemMatch && method === 'PATCH') {
    const serverId = ruleItemMatch[1]
    const ruleId = ruleItemMatch[2]
    const body = parseJsonBody<{ rule_text?: string; position?: number }>(request)
    const updated = getServerRules(state, serverId).map((rule) => rule.id === ruleId
      ? {
        ...rule,
        rule_text: body.rule_text?.trim() || rule.rule_text,
        position: typeof body.position === 'number' ? body.position : rule.position,
      }
      : rule)
    state.serverRulesByServerId[serverId] = updated
    await json(route, updated.find((rule) => rule.id === ruleId) ?? null)
    return
  }

  if (ruleItemMatch && method === 'DELETE') {
    const serverId = ruleItemMatch[1]
    const ruleId = ruleItemMatch[2]
    state.serverRulesByServerId[serverId] = getServerRules(state, serverId).filter((rule) => rule.id !== ruleId)
    await json(route, {})
    return
  }

  const onboardingMatch = pathname.match(/^\/api\/servers\/([^/]+)\/onboarding$/)
  if (onboardingMatch && method === 'GET') {
    await json(route, getOnboardingGuide(state, onboardingMatch[1]))
    return
  }

  if (onboardingMatch && method === 'PATCH') {
    const serverId = onboardingMatch[1]
    const body = parseJsonBody<{
      enabled?: boolean
      title?: string
      body?: string
      recommended_channel_ids?: string[]
      starter_tasks?: string[]
    }>(request)
    const current = getOnboardingGuide(state, serverId)
    const guide: ServerOnboardingGuide = {
      ...current,
      enabled: body.enabled ?? current.enabled,
      title: body.title ?? current.title,
      body: body.body ?? current.body,
      recommended_channel_ids: body.recommended_channel_ids ?? current.recommended_channel_ids,
      starter_tasks: body.starter_tasks ?? current.starter_tasks,
      updated_at: new Date().toISOString(),
    }
    state.onboardingGuideByServerId[serverId] = guide
    state.onboardingUpdateCount += 1
    await json(route, guide)
    return
  }

  const auditMatch = pathname.match(/^\/api\/servers\/([^/]+)\/audit-log$/)
  if (auditMatch && method === 'GET') {
    const action = url.searchParams.get('action')
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') ?? 50)))
    const entries = (state.auditLogByServerId[auditMatch[1]] ?? buildCoreAuditLog(auditMatch[1]))
      .filter((entry) => !action || entry.action === action)
      .slice(0, limit)
    await json(route, { entries, next_before: null })
    return
  }

  const reportsMatch = pathname.match(/^\/api\/servers\/([^/]+)\/reports$/)
  if (reportsMatch && method === 'GET') {
    await json(route, state.reportEntriesByServerId[reportsMatch[1]] ?? buildCoreReports(reportsMatch[1]))
    return
  }

  const resolveReportMatch = pathname.match(/^\/api\/servers\/([^/]+)\/reports\/([^/]+)\/resolve$/)
  if (resolveReportMatch && method === 'POST') {
    const serverId = resolveReportMatch[1]
    const reportId = resolveReportMatch[2]
    state.reportEntriesByServerId[serverId] = (state.reportEntriesByServerId[serverId] ?? buildCoreReports(serverId))
      .map((report) => report.id === reportId
        ? {
          ...report,
          status: 'resolved',
          resolved_at: new Date().toISOString(),
          resolved_by: state.user.id,
          resolved_by_username: state.user.username,
        }
        : report)
    await json(route, {})
    return
  }

  const timeoutsMatch = pathname.match(/^\/api\/servers\/([^/]+)\/timeouts$/)
  if (timeoutsMatch && method === 'GET') {
    await json(route, state.timeoutEntriesByServerId[timeoutsMatch[1]] ?? [])
    return
  }

  const raidEventsMatch = pathname.match(/^\/api\/servers\/([^/]+)\/raid-events$/)
  if (raidEventsMatch && method === 'GET') {
    await json(route, state.raidEventEntriesByServerId[raidEventsMatch[1]] ?? [])
    return
  }

  const bansMatch = pathname.match(/^\/api\/servers\/([^/]+)\/bans$/)
  if (bansMatch && method === 'GET') {
    await json(route, state.banEntriesByServerId[bansMatch[1]] ?? buildCoreBans())
    return
  }

  const unbanMatch = pathname.match(/^\/api\/servers\/([^/]+)\/bans\/([^/]+)$/)
  if (unbanMatch && method === 'DELETE') {
    const serverId = unbanMatch[1]
    const userId = unbanMatch[2]
    state.banEntriesByServerId[serverId] = (state.banEntriesByServerId[serverId] ?? buildCoreBans())
      .filter((ban) => ban.user_id !== userId)
    await json(route, {})
    return
  }

  const autoModMatch = pathname.match(/^\/api\/servers\/([^/]+)\/automod-rules$/)
  if (autoModMatch && method === 'GET') {
    await json(route, state.autoModRulesByServerId[autoModMatch[1]] ?? [])
    return
  }

  if (pathname === '/api/webrtc/livekit-token' && method === 'GET') {
    const channelId = url.searchParams.get('channel_id') ?? 'mock-channel'
    await json(route, {
      ws_url: 'wss://livekit.invalid',
      token: `mock-livekit-token-${channelId}`,
      room: `mock-room-${channelId}`,
      identity: state.user.id,
    })
    return
  }

  if (pathname === '/api/friends' && method === 'GET') {
    await json(route, state.friends)
    return
  }

  if (pathname === '/api/blocks' && method === 'GET') {
    await json(route, state.blockedUsers)
    return
  }

  const blockMatch = pathname.match(/^\/api\/blocks\/([^/]+)$/)
  if (blockMatch) {
    const [, userId] = blockMatch
    const username = Object.values(state.membersByServerId).flat().find((member) => member.user_id === userId)?.username ?? userId
    state.blockedUsers = state.blockedUsers.filter((person) => person.id !== userId)
    if (method === 'PUT') {
      state.friends = state.friends.filter((friend) => friend.id !== userId)
      state.blockedUsers.unshift({ id: userId, username, avatar_url: null, blocked_at: new Date().toISOString() })
    }
    await json(route, {})
    return
  }

  if (pathname === '/api/friends/requests' && method === 'GET') {
    await json(route, {
      incoming: state.incomingRequests,
      outgoing: state.outgoingRequests,
    })
    return
  }

  if (pathname === '/api/friends/requests' && method === 'POST') {
    const body = parseJsonBody<{ username?: string }>(request)
    const next = buildRequests(1, 'outgoing')[0]
    state.outgoingRequests = [
      { ...next, id: `outgoing-request-${Date.now()}`, receiver_username: body.username ?? 'New Friend' },
      ...state.outgoingRequests,
    ]
    await json(route, {})
    return
  }

  const acceptMatch = pathname.match(/^\/api\/friends\/requests\/([^/]+)\/accept$/)
  if (acceptMatch && method === 'POST') {
    const requestId = acceptMatch[1]
    const accepted = state.incomingRequests.find((item) => item.id === requestId)
    state.incomingRequests = state.incomingRequests.filter((item) => item.id !== requestId)
    if (accepted) {
      state.friends = [
        {
          id: accepted.requester_id,
          username: accepted.requester_username,
          avatar_url: null,
          status: 'online',
        },
        ...state.friends,
      ]
    }
    await json(route, {})
    return
  }

  const rejectMatch = pathname.match(/^\/api\/friends\/requests\/([^/]+)\/reject$/)
  if (rejectMatch && method === 'POST') {
    const requestId = rejectMatch[1]
    state.incomingRequests = state.incomingRequests.filter((item) => item.id !== requestId)
    state.outgoingRequests = state.outgoingRequests.filter((item) => item.id !== requestId)
    await json(route, {})
    return
  }

  const removeFriendMatch = pathname.match(/^\/api\/friends\/([^/]+)$/)
  if (removeFriendMatch && method === 'DELETE') {
    const friendId = removeFriendMatch[1]
    state.friends = state.friends.filter((friend) => friend.id !== friendId)
    await json(route, {})
    return
  }

  if (pathname === '/api/dm/channels' && method === 'GET') {
    await json(route, state.dmChannels)
    return
  }

  const hideDmMatch = pathname.match(/^\/api\/dm\/channels\/([^/]+)\/hide$/)
  if (hideDmMatch && method === 'POST') {
    state.dmChannels = state.dmChannels.filter((channel) => channel.id !== hideDmMatch[1])
    await json(route, {})
    return
  }

  if (pathname === '/api/dm/groups' && method === 'POST') {
    const body = parseJsonBody<{ member_ids?: string[]; name?: string | null }>(request)
    const picked = state.friends.filter((friend) => body.member_ids?.includes(friend.id))
    const members = [
      { id: state.user.id, username: state.user.username, avatar_url: state.user.avatar_url ?? null, status: 'online' },
      ...picked.map(({ id, username, avatar_url, status }) => ({ id, username, avatar_url, status })),
    ]
    const name = body.name?.trim() || null
    const channel = upsertDmChannel(state, {
      id: `group-${state.dmChannels.length + 1}`,
      peer_id: '00000000-0000-0000-0000-000000000000',
      peer_username: name ?? picked.map((friend) => friend.username).join(', '),
      peer_avatar_url: null,
      peer_status: 'offline',
      last_message_at: null,
      unread_count: 0,
      pinned_at: null,
      is_pinned: false,
      is_group: true,
      name,
      owner_id: state.user.id,
      members,
      created_at: new Date().toISOString(),
    })
    await json(route, channel)
    return
  }

  if (/^\/api\/dm\/groups\/[^/]+\/events$/.test(pathname) && method === 'GET') {
    await json(route, state.groupDmEvents ?? [])
    return
  }

  const groupDmMatch = pathname.match(/^\/api\/dm\/groups\/([^/]+)$/)
  if (groupDmMatch && method === 'PATCH') {
    const body = parseJsonBody<{ name?: string }>(request)
    const channel = state.dmChannels.find((item) => item.id === groupDmMatch[1])
    if (!channel) {
      await json(route, { error: 'Not found' }, 404)
      return
    }
    channel.name = body.name?.trim() || null
    channel.peer_username = channel.name
      ?? (channel.members ?? []).filter((member) => member.id !== state.user.id).map((member) => member.username).join(', ')
    await json(route, channel)
    return
  }

  const createDmMatch = pathname.match(/^\/api\/dm\/channels\/([^/]+)$/)
  if (createDmMatch && method === 'POST') {
    const peerId = createDmMatch[1]
    const friend = state.friends.find((item) => item.id === peerId)
    const channel = upsertDmChannel(state, {
      id: `dm-${peerId}`,
      peer_id: peerId,
      peer_username: friend?.username ?? 'Unknown Friend',
      peer_avatar_url: friend?.avatar_url ?? null,
      peer_status: friend?.status ?? 'offline',
      last_message_at: null,
      unread_count: 0,
      pinned_at: null,
      is_pinned: false,
    })
    await json(route, channel)
    return
  }

  const dmReadStateMatch = pathname.match(/^\/api\/dm\/channels\/([^/]+)\/read-state$/)
  if (dmReadStateMatch && method === 'GET') {
    await json(route, { peer_last_read_message_id: null })
    return
  }

  const dmPreferencesMatch = pathname.match(/^\/api\/dm\/channels\/([^/]+)\/preferences$/)
  if (dmPreferencesMatch && method === 'PATCH') {
    const body = parseJsonBody<{ pinned?: boolean }>(request)
    const channel = state.dmChannels.find((item) => item.id === dmPreferencesMatch[1])
    if (channel) {
      channel.is_pinned = !!body.pinned
      channel.pinned_at = body.pinned ? new Date().toISOString() : null
    }
    await json(route, { pinned: !!body.pinned })
    return
  }

  const dmReadMatch = pathname.match(/^\/api\/dm\/channels\/([^/]+)\/read$/)
  if (dmReadMatch && method === 'POST') {
    await json(route, {})
    return
  }

  const dmPinsMatch = pathname.match(/^\/api\/dm\/channels\/([^/]+)\/pins$/)
  if (dmPinsMatch && method === 'GET') {
    await json(route, [])
    return
  }

  const dmMessagesMatch = pathname.match(/^\/api\/dm\/messages\/([^/]+)$/)
  if (dmMessagesMatch && method === 'GET') {
    await answerMessagePage(route, url, state.dmMessagesByChannelId[dmMessagesMatch[1]] ?? [])
    return
  }

  const dmMessageItemMatch = pathname.match(/^\/api\/dm\/messages\/item\/([^/]+)$/)
  if (dmMessageItemMatch && method === 'PATCH') {
    const message = Object.values(state.dmMessagesByChannelId).flat().find((item) => item.id === dmMessageItemMatch[1])
    if (!message) {
      await json(route, { error: 'Message not found' }, 404)
      return
    }
    message.content = parseJsonBody<{ content?: string }>(request).content ?? message.content
    message.edited_at = new Date().toISOString()
    await json(route, message)
    return
  }

  if (dmMessageItemMatch && method === 'DELETE') {
    for (const [channelId, messages] of Object.entries(state.dmMessagesByChannelId)) {
      state.dmMessagesByChannelId[channelId] = withoutMessage(messages, dmMessageItemMatch[1])
    }
    await json(route, { message: 'deleted', id: dmMessageItemMatch[1] })
    return
  }

  if (dmMessagesMatch && method === 'POST') {
    const channelId = dmMessagesMatch[1]
    const body = parseJsonBody<{ content?: string; attachments?: unknown[]; reply_to_message_id?: string }>(request)
    const message = createDmMessage(state, channelId, body.content ?? '', body.attachments ?? [])
    message.reply_to = replyToMessage(state.dmMessagesByChannelId[channelId], body.reply_to_message_id)
    state.dmMessagesByChannelId[channelId] = [
      ...(state.dmMessagesByChannelId[channelId] ?? []),
      message,
    ]
    await json(route, message)
    return
  }

  const wholeServerSearchMatch = pathname.match(/^\/api\/messages\/servers\/([^/]+)\/search$/)
  if (wholeServerSearchMatch && method === 'GET') {
    const query = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const ids = (state.channelsByServerId[wholeServerSearchMatch[1]] ?? []).map((channel) => channel.id)
    await json(route, ids.flatMap((id) => state.messagesByChannelId[id] ?? []).filter((message) => message.content.toLowerCase().includes(query)))
    return
  }

  const serverMessageSearchMatch = pathname.match(/^\/api\/messages\/([^/]+)\/search$/)
  if (serverMessageSearchMatch && method === 'GET') {
    const channelId = serverMessageSearchMatch[1]
    const query = (url.searchParams.get('q') ?? '').trim().toLowerCase()
    const rows = state.messagesByChannelId[channelId] ?? []
    await json(route, query ? rows.filter((message) => message.content.toLowerCase().includes(query)) : rows)
    return
  }

  const serverPinsMatch = pathname.match(/^\/api\/messages\/([^/]+)\/pins$/)
  if (serverPinsMatch && method === 'GET') {
    const channelId = serverPinsMatch[1]
    const pinnedIds = new Set(state.pinnedMessageIdsByChannelId[channelId] ?? [])
    const pins = (state.messagesByChannelId[channelId] ?? []).filter((message) => pinnedIds.has(message.id))
    await json(route, pins)
    return
  }

  if (serverPinsMatch && method === 'POST') {
    const channelId = serverPinsMatch[1]
    const body = parseJsonBody<{ message_id?: string }>(request)
    const messageId = body.message_id ?? ''
    const message = findServerMessage(state, messageId)
    if (!message) {
      await json(route, { error: 'Message not found' }, 404)
      return
    }
    const currentPins = state.pinnedMessageIdsByChannelId[channelId] ?? []
    state.pinnedMessageIdsByChannelId[channelId] = Array.from(new Set([...currentPins, messageId]))
    await json(route, message)
    return
  }

  const serverPinDeleteMatch = pathname.match(/^\/api\/messages\/([^/]+)\/pins\/([^/]+)$/)
  if (serverPinDeleteMatch && method === 'DELETE') {
    const channelId = serverPinDeleteMatch[1]
    const messageId = serverPinDeleteMatch[2]
    state.pinnedMessageIdsByChannelId[channelId] = (state.pinnedMessageIdsByChannelId[channelId] ?? [])
      .filter((id) => id !== messageId)
    await json(route, {})
    return
  }

  const messageReactionMatch = pathname.match(/^\/api\/messages\/item\/([^/]+)\/reactions$/)
  if (messageReactionMatch && (method === 'POST' || method === 'DELETE')) {
    const messageId = messageReactionMatch[1]
    const message = findServerMessage(state, messageId)
    if (!message) {
      await json(route, { error: 'Message not found' }, 404)
      return
    }
    const emoji = method === 'POST'
      ? (parseJsonBody<{ emoji?: string }>(request).emoji ?? '')
      : (url.searchParams.get('emoji') ?? '')
    const existingReactions = message.reactions ?? []
    if (method === 'POST') {
      const current = existingReactions.find((reaction) => reaction.emoji === emoji)
      message.reactions = current
        ? existingReactions.map((reaction) =>
          reaction.emoji === emoji
            ? { ...reaction, count: Math.max(reaction.count, 0) + (reaction.reacted ? 0 : 1), reacted: true }
            : reaction,
        )
        : [...existingReactions, { emoji, count: 1, reacted: true }]
    } else {
      message.reactions = existingReactions
        .map((reaction) =>
          reaction.emoji === emoji
            ? { ...reaction, count: Math.max(reaction.count - (reaction.reacted ? 1 : 0), 0), reacted: false }
            : reaction,
        )
        .filter((reaction) => reaction.count > 0)
    }
    await json(route, message)
    return
  }

  const messageItemMatch = pathname.match(/^\/api\/messages\/item\/([^/]+)$/)
  if (messageItemMatch && method === 'PATCH') {
    const messageId = messageItemMatch[1]
    const message = findServerMessage(state, messageId)
    if (!message) {
      await json(route, { error: 'Message not found' }, 404)
      return
    }
    const body = parseJsonBody<{ content?: string }>(request)
    message.content = body.content ?? message.content
    message.edited_at = new Date().toISOString()
    await json(route, message)
    return
  }

  if (messageItemMatch && method === 'DELETE') {
    const messageId = messageItemMatch[1]
    for (const [channelId, messages] of Object.entries(state.messagesByChannelId)) {
      state.messagesByChannelId[channelId] = withoutMessage(messages, messageId)
      state.pinnedMessageIdsByChannelId[channelId] = (state.pinnedMessageIdsByChannelId[channelId] ?? [])
        .filter((id) => id !== messageId)
    }
    await json(route, { message: 'deleted', id: messageId })
    return
  }

  const serverMessagesMatch = pathname.match(/^\/api\/messages\/([^/]+)$/)
  if (serverMessagesMatch && method === 'GET') {
    await answerMessagePage(route, url, state.messagesByChannelId[serverMessagesMatch[1]] ?? [])
    return
  }

  if (serverMessagesMatch && method === 'POST') {
    const channelId = serverMessagesMatch[1]
    const body = parseJsonBody<{ content?: string; attachments?: unknown[]; reply_to_message_id?: string }>(request)
    if (state.serverMessageSendDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.serverMessageSendDelayMs))
    }
    const message = createServerMessage(state, channelId, body.content ?? '', body.attachments ?? [])
    message.reply_to = replyToMessage(state.messagesByChannelId[channelId], body.reply_to_message_id)
    state.messagesByChannelId[channelId] = [
      ...(state.messagesByChannelId[channelId] ?? []),
      message,
    ]
    await json(route, message)
    return
  }

  await json(route, { error: `Unhandled mocked endpoint: ${method} ${pathname}` }, 404)
}

function upsertDmChannel(state: MockCoreState, channel: DmChannel): DmChannel {
  state.dmChannels = [channel, ...state.dmChannels.filter((item) => item.id !== channel.id)]
  if (!state.dmMessagesByChannelId[channel.id]) {
    state.dmMessagesByChannelId[channel.id] = []
  }
  return channel
}

function createDmMessage(
  state: MockCoreState,
  channelId: string,
  content: string,
  attachments: unknown[],
): MessageWithAuthor {
  return {
    id: `message-${channelId}-${Date.now()}`,
    channel_id: channelId,
    content,
    attachments: attachments as MessageWithAuthor['attachments'],
    reactions: [],
    edited_at: null,
    created_at: new Date().toISOString(),
    author: {
      user_id: state.user.id,
      username: state.user.username,
      avatar_url: state.user.avatar_url,
      role_color: null,
    },
  }
}

const DELETED_REPLY = { id: null, author: null, preview: '', has_attachments: false, deleted: true }

function withoutMessage(messages: MessageWithAuthor[], id: string): MessageWithAuthor[] {
  return messages
    .filter((message) => message.id !== id)
    .map((message) => (message.reply_to?.id === id ? { ...message, reply_to: DELETED_REPLY } : message))
}

function replyToMessage(messages: MessageWithAuthor[] | undefined, id: string | undefined): MessageWithAuthor['reply_to'] {
  if (!id) return undefined
  const target = messages?.find((message) => message.id === id)
  if (!target) return DELETED_REPLY
  return {
    id,
    author: { user_id: target.author.user_id, username: target.author.username },
    preview: target.content.slice(0, 120),
    has_attachments: (target.attachments?.length ?? 0) > 0,
    deleted: false,
  }
}

function createServerMessage(
  state: MockCoreState,
  channelId: string,
  content: string,
  attachments: unknown[],
): MessageWithAuthor {
  return {
    id: `message-${channelId}-${Date.now()}`,
    channel_id: channelId,
    content,
    attachments: attachments as MessageWithAuthor['attachments'],
    reactions: [],
    edited_at: null,
    created_at: new Date().toISOString(),
    author: {
      user_id: state.user.id,
      username: state.user.username,
      avatar_url: state.user.avatar_url,
      role_color: '#93c5fd',
    },
  }
}

function slugifyChannelName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    || 'channel'
}

function findServerMessage(state: MockCoreState, messageId: string): MessageWithAuthor | null {
  for (const messages of Object.values(state.messagesByChannelId)) {
    const message = messages.find((entry) => entry.id === messageId)
    if (message) return message
  }
  return null
}

function findInviteServer(state: MockCoreState, inviteCode: string): Server | null {
  return state.inviteServersByCode[inviteCode]
    ?? state.servers.find((server) => server.invite_code === inviteCode)
    ?? null
}

function getServerRoles(state: MockCoreState, serverId: string): ServerRole[] {
  if (!state.serverRolesByServerId[serverId]) {
    state.serverRolesByServerId[serverId] = buildCoreRoles()
  }
  return state.serverRolesByServerId[serverId]
}

function getServerRules(state: MockCoreState, serverId: string): ServerRule[] {
  if (!state.serverRulesByServerId[serverId]) {
    state.serverRulesByServerId[serverId] = buildCoreRules(serverId)
  }
  return state.serverRulesByServerId[serverId]
}

function getOnboardingGuide(state: MockCoreState, serverId: string): ServerOnboardingGuide {
  if (!state.onboardingGuideByServerId[serverId]) {
    state.onboardingGuideByServerId[serverId] = buildCoreOnboardingGuide(serverId)
  }
  return state.onboardingGuideByServerId[serverId]
}

function parseJsonBody<T extends Record<string, unknown>>(request: Request): Partial<T> {
  const raw = request.postData()
  if (!raw) return {}
  try {
    return JSON.parse(raw) as Partial<T>
  } catch {
    return {}
  }
}

/** One page of a conversation, as the server answers it. */
async function answerMessagePage(route: Route, url: URL, messages: MessageWithAuthor[]) {
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') ?? 50)))
  const around = url.searchParams.get('around')
  const after = url.searchParams.get('after')
  const before = url.searchParams.get('before')
  if ([around, after, before].filter(Boolean).length > 1) {
    await json(route, { error: 'Choose only one of before, after and around' }, 400)
    return
  }
  if (around || after) {
    const targetIndex = messages.findIndex((message) => message.id === (around ?? after))
    if (targetIndex < 0) {
      await json(route, { error: 'Message not found in this channel' }, 404)
      return
    }
    const start = after ? targetIndex + 1 : Math.max(0, targetIndex - Math.floor(limit / 2))
    const end = after ? start + limit : targetIndex + limit - Math.floor(limit / 2)
    await json(route, messages.slice(start, end))
    return
  }
  const beforeIndex = before ? messages.findIndex((message) => message.id === before) : messages.length
  await json(route, messages.slice(0, Math.max(0, beforeIndex)).slice(-limit))
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Waits for the app itself. Until it is ready, its layout with empty places shows the same class names. */
export async function waitForApp(page: Page): Promise<void> {
  await expect(page.locator('main#app-content')).toBeVisible()
  await expect(page.locator('.app-skeleton')).toHaveCount(0)
}

/**
 * Drops the realtime connection as a server outage would: the open socket closes abnormally and
 * every reconnect fails until `restoreMockSocketServer` is called.
 */
export async function dropMockSocketServer(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __mockSocketOffline?: boolean
      __mockSockets?: Array<{ readyState: number; onclose: ((event: CloseEvent) => void) | null }>
    }
    w.__mockSocketOffline = true
    const socket = (w.__mockSockets ?? []).at(-1)
    if (!socket) return
    socket.readyState = 3
    socket.onclose?.(new CloseEvent('close', { code: 1006, reason: 'mock server down' }))
  })
}

export async function restoreMockSocketServer(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __mockSocketOffline?: boolean }).__mockSocketOffline = false
  })
}
