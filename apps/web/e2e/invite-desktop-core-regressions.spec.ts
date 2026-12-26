import { expect, test, type Page } from '@playwright/test'
import {
  buildCoreChannels,
  buildCoreMembers,
  buildCoreRules,
  buildCoreServer,
  buildServerMessage,
  createMockCoreState,
  installMockCoreApi,
} from './mock-core-api'

async function chooseAddServer(page: Page, action: 'Create a server' | 'Join with an invite') {
  await page.getByRole('button', { name: 'Add a server', exact: true }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

async function installMockTauriRuntime(page: Page, updateVersion: string | null = null) {
  await page.addInitScript((updateVersion) => {
    const openedUrls: string[] = []
    const updaterCalls: string[] = []
    Object.assign(window, { __testOpenedUrls: openedUrls, __testUpdaterCalls: updaterCalls })
    const tauriInternals = {
      invoke: async (cmd: string, args?: { payload?: { prefixedKey?: string }; url?: string }) => {
        if (cmd === 'plugin:opener|open_url' && args?.url) {
          openedUrls.push(args.url)
          return null
        }
        if (cmd === 'plugin:app|version') return '0.2.0-desktop-test'
        if (cmd.startsWith('plugin:updater|')) updaterCalls.push(cmd.slice('plugin:updater|'.length))
        if (cmd === 'plugin:updater|check') {
          return updateVersion && { rid: updaterCalls.length, currentVersion: '0.2.0', version: updateVersion, rawJson: {} }
        }
        if (cmd === 'plugin:updater|download') return 99
        // The installer takes over from here.
        if (cmd === 'plugin:updater|install') return new Promise(() => {})
        if (cmd === 'plugin:autostart|is_enabled') return true
        if (cmd === 'plugin:secure-storage|get_item' && args?.payload?.prefixedKey === 'voxpery-auth-token') {
          return 'mock-token'
        }
        return null
      },
      transformCallback: () => 1,
      unregisterCallback: () => {},
      convertFileSrc: (filePath: string) => filePath,
    }
    Object.defineProperty(window, '__TAURI_INTERNALS__', {
      value: tauriInternals,
      configurable: true,
    })
    Object.defineProperty(navigator, 'userAgent', {
      value: `${navigator.userAgent} Tauri Windows`,
      configurable: true,
    })
    Object.defineProperty(navigator, 'platform', {
      value: 'Win32',
      configurable: true,
    })
  }, updateVersion)
}

test.describe('mocked invite and desktop runtime regressions', () => {
  test('downloads an update in the background and installs it from the corner', { tag: '@core' }, async ({ page }) => {
    await installMockTauriRuntime(page, '0.3.0')
    await installMockCoreApi(page, createMockCoreState())
    await page.goto('/social')

    const corner = page.getByRole('contentinfo', { name: 'Voxpery support' })
    const restart = corner.getByRole('button', { name: 'Restart to update' })
    await expect(restart).toBeVisible()
    await expect(corner.getByRole('link')).toHaveText(['Support Voxpery'])
    const calls = () => page.evaluate(() => (window as Window & { __testUpdaterCalls?: string[] }).__testUpdaterCalls!)
    expect((await calls()).filter((call) => call === 'download')).toHaveLength(1)
    expect(await calls()).not.toContain('install')

    await restart.click()
    await expect(corner.getByRole('button', { name: 'Installing…' })).toBeDisabled()
    expect((await calls()).slice(-1)).toEqual(['install'])
  })

  test('shows only the support link in the corner of an up-to-date desktop app', async ({ page }) => {
    await installMockTauriRuntime(page)
    await installMockCoreApi(page, createMockCoreState())
    await page.goto('/social')
    const corner = page.getByRole('contentinfo', { name: 'Voxpery support' })
    await expect(corner.locator('.support-dock-action')).toHaveText(['Support Voxpery'])
  })

  test('keeps the desktop root on login when signed out', { tag: '@core' }, async ({ page }) => {
    await installMockTauriRuntime(page)
    await installMockCoreApi(page, createMockCoreState({ authenticated: false }))
    await page.goto('/')

    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: 'Voxpery' })).toBeVisible()
  })

  test('keeps the desktop root in the app and public pages available separately', async ({ page }) => {
    await installMockTauriRuntime(page)
    await installMockCoreApi(page, createMockCoreState())
    await page.goto('/')

    await expect(page).toHaveURL(/\/social$/)
    await page.goto('/about')
    await expect(page.getByRole('heading', { name: 'Voxpery', level: 1 })).toBeVisible()
    await page.goto('/compare')
    await expect(page.getByRole('heading', { name: 'Voxpery', level: 1, exact: true })).toBeVisible()
  })

  test('opens About Voxpery from Settings without leaving the web app', async ({ page }) => {
    await installMockCoreApi(page, createMockCoreState())
    await page.goto('/social')
    await page.getByRole('button', { name: 'Settings' }).click()

    const [aboutTab] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('button', { name: 'About Voxpery' }).click(),
    ])
    await expect(aboutTab).toHaveURL(/\/about$/)
    await expect(aboutTab.getByRole('heading', { name: 'Voxpery', level: 1 })).toBeVisible()
    await expect(page).toHaveURL(/\/social$/)
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
    await aboutTab.close()
  })

  for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 568 }]) {
    test(`shows signed-out invite visitors the server and both ways in at ${viewport.width}px`, { tag: viewport.width === 1280 ? '@core' : [] }, async ({ page }) => {
      await page.setViewportSize(viewport)
      const inviteServer = buildCoreServer({ id: 'server-invite-core', name: 'Invite Guild', invite_code: 'core-invite' })
      const state = createMockCoreState({ authenticated: false, servers: [], inviteServersByCode: { 'core-invite': inviteServer } })
      await installMockCoreApi(page, state)

      await page.goto('/invite/core-invite')
      await expect(page).toHaveURL(/\/invite\/core-invite$/)
      await expect(page.getByText('You\'re invited to')).toBeVisible()
      await expect(page.getByRole('heading', { level: 1, name: 'Invite Guild' })).toBeVisible()
      await expect(page.getByText(/\d+ members?/)).toBeVisible()
      const createAccount = page.getByRole('button', { name: 'Create account' })
      const signIn = page.getByRole('button', { name: 'Sign in' })
      await expect(createAccount).toBeInViewport({ ratio: 1 })
      await expect(signIn).toBeInViewport({ ratio: 1 })
      // "Sign in" is as readable as "Create account": full width, full opacity, the main text color.
      expect(await signIn.evaluate((button) => {
        const style = getComputedStyle(button)
        const text = getComputedStyle(document.documentElement).getPropertyValue('--text-primary').trim()
        const probe = document.createElement('span')
        probe.style.color = text
        document.body.appendChild(probe)
        const textColor = getComputedStyle(probe).color
        probe.remove()
        return {
          opacity: style.opacity,
          sameWidth: Math.abs(button.getBoundingClientRect().width - document.querySelector('.invite-actions .auth-btn')!.getBoundingClientRect().width) <= 1,
          primaryText: style.color === textColor,
        }
      })).toEqual({ opacity: '1', sameWidth: true, primaryText: true })
      await expect(page.getByRole('button', { name: 'Join server' })).toHaveCount(0)

      await createAccount.click()
      await expect(page).toHaveURL(/\/register\?redirect=%2Finvite%2Fcore-invite$/)
      await page.goBack()
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page).toHaveURL(/\/login\?redirect=%2Finvite%2Fcore-invite$/)
      if (viewport.width !== 1280) return

      // Signing in returns to the invite, now with the join button.
      await page.route('**/api/auth/login', async (route) => {
        state.authenticated = true
        await route.fulfill({ json: { token: 'mock-token', user: state.user } })
      })
      await page.getByLabel('Email or Username').fill('member@example.com')
      await page.getByLabel('Password', { exact: true }).fill('correct horse battery')
      await page.getByRole('button', { name: 'Sign In', exact: true }).click()
      await expect(page).toHaveURL(/\/invite\/core-invite$/)
      await expect(page.getByRole('button', { name: 'Join server' })).toBeVisible()
    })
  }

  test('offers only sign-in on an invite when registration is closed, and sign-in on a dead invite', async ({ page }) => {
    const inviteServer = buildCoreServer({ id: 'server-invite-core', name: 'Invite Guild', invite_code: 'core-invite' })
    const state = createMockCoreState({ authenticated: false, servers: [], inviteServersByCode: { 'core-invite': inviteServer } })
    state.features = { ...state.features, registration_mode: 'closed' }
    await installMockCoreApi(page, state)

    await page.goto('/invite/core-invite')
    await expect(page.getByRole('heading', { name: 'Sign in to join' })).toBeVisible()
    await expect(page).toHaveTitle('Join Invite Guild | Voxpery')
    await expect(page.getByText('This server is not accepting new accounts.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create account' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()

    await page.goto('/invite/doesnotexist')
    await expect(page.getByRole('heading', { name: 'Invite unavailable' })).toBeVisible()
    await expect(page.getByText('This invite may have expired or been removed. Ask for a new link.')).toBeVisible()
    await expect(page.getByText(/Invalid invite code/i)).toHaveCount(0)
    await expect(page).toHaveTitle('Invite | Voxpery')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })

  test('keeps the desktop app sending signed-out invite visitors to sign-in', { tag: '@core' }, async ({ page }) => {
    await installMockTauriRuntime(page)
    await installMockCoreApi(page, createMockCoreState({ authenticated: false }))

    await page.goto('/invite/core-invite')

    await expect(page).toHaveURL(/\/login\?redirect=%2Finvite%2Fcore-invite/)
  })

  test('requires server rules acceptance before joining from an invite', { tag: '@core' }, async ({ page }) => {
    const inviteServer = buildCoreServer({
      id: 'server-invite-core',
      name: 'Invite Guild',
      description: 'A joinable community for release smoke coverage.',
      invite_code: 'core-invite',
    })
    const channels = buildCoreChannels(inviteServer.id)
    const state = createMockCoreState({
      servers: [],
      inviteServersByCode: { [inviteServer.invite_code]: inviteServer },
      channelsByServerId: { [inviteServer.id]: channels },
      membersByServerId: { [inviteServer.id]: buildCoreMembers() },
      serverRulesByServerId: { [inviteServer.id]: buildCoreRules(inviteServer.id) },
    })
    await installMockCoreApi(page, state)

    await page.goto('/invite/core-invite')

    await expect(page.getByRole('heading', { level: 1, name: 'Invite Guild' })).toBeVisible()
    await expect(page.getByText('A joinable community for release smoke coverage.')).toBeVisible()
    await expect(page.getByText('Server Rules', { exact: true })).toBeVisible()
    await expect(page.getByText('Be respectful to other members.')).toBeVisible()

    const joinButton = page.getByRole('button', { name: 'Join server' })
    await expect(joinButton).toBeDisabled()

    await page.getByLabel('I have read and agree to the server rules').check()
    await expect(joinButton).toBeEnabled()
    await joinButton.click()

    await expect(page).toHaveURL(/\/servers/)
    await expect(page.getByText('Invite Guild').first()).toBeVisible()
    expect(state.serverJoinCount).toBe(1)
    expect(state.joinedInviteCodes).toEqual(['core-invite'])
    expect(state.servers.some((server) => server.id === inviteServer.id)).toBe(true)
  })

  test('keeps the agreement and the buttons in view beside ten long rules', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    const inviteServer = buildCoreServer({ id: 'server-invite-core', name: 'Invite Guild', description: 'Line\n'.repeat(30), invite_code: 'core-invite' })
    const [rule] = buildCoreRules(inviteServer.id)
    const rules = Array.from({ length: 10 }, (_, index) => ({ ...rule, id: `rule-${index}`, rule_text: `Rule ${index + 1}. ${'Keep it friendly for everyone here. '.repeat(6)}` }))
    await installMockCoreApi(page, createMockCoreState({
      servers: [], inviteServersByCode: { 'core-invite': inviteServer }, serverRulesByServerId: { [inviteServer.id]: rules },
    }))
    await page.goto('/invite/core-invite')
    const accept = page.getByLabel('I have read and agree to the server rules')
    await expect(accept).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: 'Not now' })).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: 'Join server' })).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: 'Join server' })).toBeDisabled()
    await page.getByText(/^Rule 10\./).scrollIntoViewIfNeeded()
    await expect(page.getByText(/^Rule 10\./)).toBeInViewport()
    await expect(accept).toBeInViewport({ ratio: 1 })
    expect(await page.locator('.auth-page').evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true)
  })

  test('asks for the rules in the join dialog too', { tag: '@core' }, async ({ page }) => {
    const inviteServer = buildCoreServer({ id: 'server-invite-core', name: 'Invite Guild', invite_code: 'core-invite' })
    const state = createMockCoreState({
      servers: [],
      inviteServersByCode: { [inviteServer.invite_code]: inviteServer },
      serverRulesByServerId: { [inviteServer.id]: buildCoreRules(inviteServer.id) },
    })
    await installMockCoreApi(page, state)

    await page.goto('/servers')
    await chooseAddServer(page, 'Join with an invite')
    const dialog = page.getByRole('dialog', { name: 'Join a Server' })
    const join = dialog.getByRole('button', { name: 'Join', exact: true })
    await dialog.getByRole('textbox', { name: 'Invite link or code' }).fill('core-invite')
    await join.click()
    await expect(dialog.getByText('Be respectful to other members.')).toBeVisible()
    await expect(join).toBeDisabled()
    expect(state.serverJoinCount).toBe(0)

    // Another code starts over, without the rules of the first one.
    await dialog.getByRole('textbox', { name: 'Invite link or code' }).fill('core-invit')
    await expect(dialog.getByText('Be respectful to other members.')).toHaveCount(0)
    await dialog.getByRole('textbox', { name: 'Invite link or code' }).fill('core-invite')
    await join.click()

    await dialog.getByLabel('I have read and agree to the server rules').check()
    await join.click()
    await expect(page).toHaveURL(/\/servers\/server-invite-core/)
    expect(state.serverJoinCount).toBe(1)
  })

  test('opens a server created or joined from the social page', { tag: '@core' }, async ({ page }) => {
    const inviteServer = buildCoreServer({ id: 'server-invite-core', name: 'Invite Guild', invite_code: 'core-invite' })
    const state = createMockCoreState({
      servers: [buildCoreServer({ id: 'server-member', name: 'Home Guild', invite_code: 'home-invite' })],
      inviteServersByCode: { [inviteServer.invite_code]: inviteServer },
      serverRulesByServerId: { [inviteServer.id]: [] },
    })
    await installMockCoreApi(page, state)

    await page.goto('/social')
    await chooseAddServer(page, 'Create a server')
    await page.getByRole('textbox', { name: 'Server name' }).fill('Fresh Guild')
    await page.getByRole('button', { name: 'Create server', exact: true }).click()
    await expect(page).toHaveURL(/\/servers/)
    await expect(page.locator('.channel-sidebar').getByText('Fresh Guild')).toBeVisible()

    await page.goto('/social')
    await chooseAddServer(page, 'Join with an invite')
    await page.getByRole('textbox', { name: 'Invite link or code' }).fill('core-invite')
    await page.getByRole('button', { name: 'Join', exact: true }).click()
    await expect(page).toHaveURL(/\/servers\/server-invite-core/)
    await expect(page.locator('.channel-sidebar').getByText('Invite Guild')).toBeVisible()
  })

  test('offers a way out of an invalid invite and opens servers the user already joined', { tag: '@core' }, async ({ page }) => {
    const memberServer = buildCoreServer({ id: 'server-member', name: 'Home Guild', invite_code: 'home-invite' })
    const state = createMockCoreState({
      servers: [memberServer],
      inviteServersByCode: { [memberServer.invite_code]: memberServer },
      channelsByServerId: { [memberServer.id]: buildCoreChannels(memberServer.id) },
      membersByServerId: { [memberServer.id]: buildCoreMembers() },
    })
    await installMockCoreApi(page, state)

    await page.goto('/invite/doesnotexist')
    await expect(page.getByRole('main')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Invite unavailable' })).toBeVisible()
    await expect(page.getByText(/Invalid invite code/i)).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to Voxpery' }).click()
    await expect(page).not.toHaveURL(/\/invite\//)

    await page.goto('/invite/home-invite')
    await expect(page.getByRole('heading', { name: 'You’re already a member' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Join server' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Open server' }).click()
    await expect(page).toHaveURL(/\/servers/)
    expect(state.serverJoinCount).toBe(0)
  })

  test('opens an invite link from chat inside the desktop app without a browser', { tag: '@core' }, async ({ page }) => {
    const homeServer = buildCoreServer()
    const homeChannels = buildCoreChannels(homeServer.id)
    const general = homeChannels.find((channel) => channel.name === 'general')!
    const inviteServer = buildCoreServer({ id: 'server-invite-chat', name: 'Linked Guild', invite_code: 'core-invite' })
    const state = createMockCoreState({
      servers: [homeServer],
      channelsByServerId: { [homeServer.id]: homeChannels, [inviteServer.id]: buildCoreChannels(inviteServer.id) },
      membersByServerId: { [homeServer.id]: buildCoreMembers(), [inviteServer.id]: buildCoreMembers() },
      inviteServersByCode: { [inviteServer.invite_code]: inviteServer },
    })
    await installMockTauriRuntime(page)
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 768 })

    // Use the public invite origin this desktop build shares, as shown in Invite People.
    await page.goto('/servers')
    await page.getByTitle('Server menu').click()
    await page.getByRole('menuitem', { name: 'Invite People' }).click()
    const shared = await page.getByRole('textbox', { name: 'Invite link' }).inputValue()
    const inviteLink = `${new URL(shared).origin}/invite/core-invite`
    state.messagesByChannelId[general.id] = [buildServerMessage(general.id, `Come hang out: ${inviteLink}`)]
    await page.reload()
    await page.locator('.chat-messages').getByText(inviteLink).click()

    await expect(page).toHaveURL(/\/invite\/core-invite$/)
    await expect(page.getByRole('dialog', { name: 'External Link Warning' })).toHaveCount(0)
    await page.getByLabel('I have read and agree to the server rules').check()
    await page.getByRole('button', { name: 'Join server', exact: true }).click()
    await expect(page).toHaveURL(/\/servers/)
    expect(state.joinedInviteCodes).toEqual(['core-invite'])
    expect(await page.evaluate(() => (window as unknown as { __testOpenedUrls: string[] }).__testOpenedUrls)).toEqual([])
  })

  test('keeps desktop-only settings visible when the web shell runs inside Tauri', async ({ page }) => {
    const state = createMockCoreState()
    await installMockTauriRuntime(page)
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 768 })

    await page.goto('/social')
    await page.getByRole('button', { name: 'Settings' }).click()
    const settingsModal = page.locator('.user-settings-modal')
    await page.getByRole('button', { name: 'Communication' }).click()
    await expect(settingsModal.getByText('Desktop notifications', { exact: true })).toBeVisible()

    await settingsModal.getByRole('button', { name: 'Desktop', exact: true }).click()
    await expect(settingsModal).toContainText('App updates')
    await expect(settingsModal).toContainText('Installed version: 0.2.0-desktop-test.')
    await expect(settingsModal).toContainText('Launch on startup')
    await expect(settingsModal).toContainText('Keep running in tray on close')

    // The self-hosted server field matches the other settings controls, not the sign-in card.
    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate(async (theme) => {
        const { setThemePreference } = await import('/src/theme.ts')
        setThemePreference({ theme, customAccent: null, customThemeColor: null, customThemeMode: theme })
      }, theme)
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme)
      const looks = await settingsModal.evaluate((modal) => {
        const input = modal.querySelector<HTMLInputElement>('#custom-server-address-settings')!
        const check = [...modal.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Check')!
        const checkNow = [...modal.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Check now')!
        const label = modal.querySelector<HTMLLabelElement>('label[for="custom-server-address-settings"]')!
        const style = getComputedStyle(input)
        const probe = document.createElement('div')
        probe.style.background = 'var(--bg-input)'
        modal.append(probe)
        const inputBackground = getComputedStyle(probe).backgroundColor
        probe.remove()
        return {
          inputHeight: input.getBoundingClientRect().height,
          inputBackground: style.backgroundColor,
          expectedBackground: inputBackground,
          checkHeight: check.getBoundingClientRect().height,
          checkNowHeight: checkNow.getBoundingClientRect().height,
          checkClass: check.className,
          labelTransform: getComputedStyle(label).textTransform,
        }
      })
      expect(looks.inputHeight, theme).toBeGreaterThanOrEqual(looks.checkHeight)
      expect(looks.inputBackground, theme).toBe(looks.expectedBackground)
      expect(looks.checkClass, theme).toContain('settings-button')
      expect(looks.checkHeight, theme).toBeCloseTo(looks.checkNowHeight, 0)
      expect(looks.labelTransform, theme).toBe('none')
    }

    await settingsModal.getByRole('button', { name: 'About Voxpery' }).click()
    await expect.poll(() => page.evaluate(() => (
      window as Window & { __testOpenedUrls: string[] }
    ).__testOpenedUrls)).toContain('https://voxpery.com/about')
    await expect(page).toHaveURL(/\/social$/)
  })
})
