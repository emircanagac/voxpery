import { verifyGoogleLoginReturns } from './google-auth-redirects-fixture'
import { expect, test, type Locator } from '@playwright/test'
import { enableNotificationsFromSettings, installMockNotificationPermission } from './notification-prompt-fixture'
import {
  buildCoreChannels,
  buildCoreMembers,
  buildCoreServer,
  buildFriends,
  buildRequests,
  buildServerMessage,
  createMockCoreState,
  dropMockSocketServer,
  installMockCoreApi,
  restoreMockSocketServer,
  waitForApp,
} from './mock-core-api'
import { openSettingsSection } from './settings-navigation'

test.describe('mocked mobile web smoke', () => {
  test('opens the DM or channel a clicked notification is about on a phone', async ({ page }) => {
    const server = buildCoreServer()
    const channels = buildCoreChannels(server.id)
    const announcements = channels[1]
    await installMockCoreApi(page, createMockCoreState({
      servers: [server], channelsByServerId: { [server.id]: channels },
      dmChannels: [{ id: 'dm-ready', peer_id: 'friend-01', peer_username: 'Friend 01', peer_avatar_url: null, peer_status: 'online', unread_count: 0, last_message_at: null, pinned_at: null, is_pinned: false }],
    }))

    // With no window open, the service worker starts one at the target.
    const target = { kind: 'server_channel', serverId: server.id, channelId: announcements.id }
    await page.goto(`/servers#notification=${encodeURIComponent(JSON.stringify(target))}`)
    await expect(page.getByRole('textbox', { name: `Message #${announcements.name}` })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('')

    // With a window open, the service worker hands it the clicked notification.
    await page.evaluate(() => {
      navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {
        data: { type: 'voxpery-notification-click', target: { kind: 'dm', channelId: 'dm-ready', messageId: null } },
      }))
    })
    await expect(page).toHaveURL(/\/social\/dm$/)
    await expect(page.getByRole('textbox', { name: 'Message @Friend 01' })).toBeVisible()
  })

  for (const width of [320, 375, 430]) {
    for (const path of ['/servers', '/social']) {
      test(`shows the reconnecting banner at ${width}px on ${path} without covering a control and clears it on return`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 })
        const server = buildCoreServer()
        await installMockCoreApi(page, createMockCoreState({
          servers: [server], channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
        }))
        await page.clock.install()
        await page.goto(path)
        // A conversation has no top bar on a phone.
        await expect(page.locator(path === '/servers' ? '.chat-header' : '.shell-topbar').first()).toBeVisible()
        const banner = page.getByRole('status').filter({ hasText: 'Connection lost' })
        await expect(banner).toHaveCount(0)

        await dropMockSocketServer(page)
        await expect(banner).toBeVisible({ timeout: 8000 })
        const box = (await banner.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
        await expect(banner.getByText('Connection lost')).toBeVisible()
        await expect(banner.getByRole('button', { name: 'Try now' })).toBeInViewport({ ratio: 1 })

        // It sits between the top bar and the page and overlaps no control of the app.
        const overlap = await page.evaluate(() => {
          const bannerElement = document.querySelector('.connection-banner')!
          const own = bannerElement.getBoundingClientRect()
          const content = document.querySelector('#app-content')!.getBoundingClientRect()
          const covered = [...document.querySelectorAll('button, a[href], input, textarea, select, [role="button"]')]
            .filter((element) => !bannerElement.contains(element))
            .filter((element) => {
              const rect = element.getBoundingClientRect()
              if (rect.width === 0 || rect.height === 0) return false
              const style = getComputedStyle(element)
              if (style.visibility === 'hidden' || style.pointerEvents === 'none') return false
              return rect.left < own.right - 0.5 && rect.right > own.left + 0.5
                && rect.top < own.bottom - 0.5 && rect.bottom > own.top + 0.5
            })
            .map((element) => element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 30) || element.tagName)
          return { covered, contentTop: content.top, bannerBottom: own.bottom }
        })
        expect(overlap.covered).toEqual([])
        expect(overlap.contentTop).toBeGreaterThanOrEqual(overlap.bannerBottom - 0.5)
        await page.getByRole('button', path === '/servers' ? { name: 'Open channel list' } : { name: 'Voxpery', exact: false }).first().click({ trial: true })

        // With the clock stopped no automatic retry can clear the banner: only the button reconnects.
        await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
        // A retry that began just before fails first, while the server is still down.
        await page.clock.runFor(100)
        await restoreMockSocketServer(page)
        await expect(banner).toBeVisible()
        await banner.getByRole('button', { name: 'Try now' }).click()
        await page.clock.runFor(100)
        await expect(banner).toHaveCount(0)
      })
    }
  }

  test('opens Settings directly from the compact topbar and restores focus on dismissal', async ({ page }) => {
    const server = buildCoreServer()
    await installMockCoreApi(page, createMockCoreState({
      servers: [server], channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    }))
    for (const width of [320, 390, 800]) {
      await page.setViewportSize({ width, height: width === 800 ? 600 : 844 })
      for (const path of ['/social', '/servers']) {
        await page.goto(path)
        if (path === '/servers' && width < 620) await page.getByRole('button', { name: 'Open channel list', exact: true }).click()
        const opener = page.getByRole('button', { name: 'Settings', exact: true })
        await expect(opener).toHaveCount(1)
        await expect(opener).toBeInViewport()
        await expectNoHorizontalOverflow(page.locator('.shell-topbar'))
        await opener.click()
        const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
        await expect(settings).toBeVisible()
        await expect(page.getByRole('dialog', { name: /Profile/ })).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(settings).toHaveCount(0)
        await expect(opener).toBeFocused()
        // Closing takes its step out of the history; loading a page before that would be cut short.
        await expect.poll(() => page.evaluate(() => (history.state as { voxperyLayer?: number } | null)?.voxperyLayer ?? 0)).toBe(0)
      }
    }
    await page.setViewportSize({ width: 1920, height: 1080 })
    await expect(page.locator('.left-bottom-panel').getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
    await expect(page.locator('.shell-mobile-settings')).not.toBeVisible()
  })

  test('keeps the add button above the account dock with a long mobile server rail', async ({ page }) => {
    test.slow() // eight page loads
    const servers = Array.from({ length: 20 }, (_, index) => buildCoreServer({
      id: `mobile-rail-${index}`, name: `Mobile Guild ${index}`, invite_code: `mobile-guild-${index}`,
    }))
    await installMockCoreApi(page, createMockCoreState({
      servers, channelsByServerId: { [servers[0].id]: buildCoreChannels(servers[0].id) },
    }))
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 800, height: 600 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport)
      for (const route of ['/social', '/servers']) {
        await page.goto(route)
        await waitForApp(page)
        if (route === '/servers' && viewport.width !== 800) await page.getByRole('button', { name: 'Open channel list', exact: true }).click()
        const dock = (await page.locator('.left-bottom-panel').boundingBox())!
        const button = page.getByRole('button', { name: 'Add a server', exact: true })
        await expect(button).toBeInViewport({ ratio: 1 })
        const box = (await button.boundingBox())!
        // Above the phone layout the dock starts beside the servers.
        expect(box.y + box.height <= dock.y || box.x + box.width <= dock.x).toBe(true)
        for (const [action, dialog] of [['Create a server', 'Create your server'], ['Join with an invite', 'Join a Server']]) {
          await button.click()
          await expect(page.getByRole('menu', { name: 'Add a server' })).toBeInViewport({ ratio: 1 })
          await page.getByRole('menuitem', { name: action }).click()
          await expect(page.getByRole('dialog', { name: dialog, exact: true })).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(button).toBeFocused()
        }
        const scroller = page.locator('.server-sidebar-scroll')
        expect(await scroller.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
        await scroller.evaluate(el => el.scrollTo(0, el.scrollHeight))
        await expect(page.getByRole('button', { name: 'Mobile Guild 19', exact: true })).toBeInViewport()
      }
    }
  })

  test('exposes public navigation on About and Compare without horizontal overflow', async ({ page }) => {
    await installMockCoreApi(page, createMockCoreState())
    for (const path of ['/about', '/compare']) {
      await page.goto(path)
      const toggle = page.getByRole('button', { name: 'Open navigation', exact: true })
      await toggle.click()
      const nav = page.getByRole('navigation', { name: 'Primary', exact: true })
      for (const name of ['Compare', 'Source', 'Contribute', 'Security']) {
        await expect(nav.getByRole('link', { name, exact: true })).toBeVisible()
      }
      await expect(nav.getByRole('link', { name: 'Releases', exact: true })).toHaveCount(0)
      await expect(page.getByRole('link', { name: /Download/ })).toHaveCount(0)
      await expectNoHorizontalOverflow(page.locator('.about-topbar'))
      await page.keyboard.press('Escape')
      await expect(toggle).toBeFocused()
      await expect(nav).not.toBeVisible()
      await toggle.click()
      await nav.getByRole('link', { name: 'Compare', exact: true }).click()
      await expect(page).toHaveURL(/\/compare$/)
      await expect(page.getByRole('navigation', { name: 'Primary', exact: true })).not.toBeVisible()
    }
  })

  test('gives compact channel and DM search room for a query and keeps Close usable', async ({ page }) => {
    const server = buildCoreServer()
    await installMockCoreApi(page, createMockCoreState({
      servers: [server], channelsByServerId: { [server.id]: buildCoreChannels(server.id) }, friends: buildFriends(1),
    }))
    await page.setViewportSize({ width: 390, height: 844 })
    for (const path of ['/servers', '/social']) {
      await page.goto(path)
      if (path === '/social') await page.getByRole('button', { name: 'Message Friend 01', exact: true }).click()
      await page.getByRole('button', { name: 'Search in conversation', exact: true }).click()
      const input = page.getByRole('textbox', { name: 'Search messages', exact: true })
      await input.fill('A useful search query')
      const results = page.getByRole('complementary', { name: 'Search results' })
      await expect(results).toBeInViewport()
      await expectNoHorizontalOverflow(results)
      expect((await input.boundingBox())!.width).toBeGreaterThan(200)
      await expect(page.getByRole('button', { name: 'Close search', exact: true })).toBeInViewport()
      await expectNoHorizontalOverflow(page.locator('.chat-header--searching'))
      await page.getByRole('button', { name: 'Close search', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Search in conversation', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Search in conversation', exact: true })).toBeFocused()
    }
  })

  test('keeps mobile chat stable and requests notification permission only from Settings', async ({ page }) => {
    const server = buildCoreServer()
    const channels = buildCoreChannels(server.id)
    const general = channels.find((channel) => channel.name === 'general')!
    await installMockCoreApi(page, createMockCoreState({
      servers: [server], channelsByServerId: { [server.id]: channels },
      membersByServerId: { [server.id]: buildCoreMembers() },
      messagesByChannelId: { [general.id]: [buildServerMessage(general.id, 'Mobile notification test message')] },
    }))
    await installMockNotificationPermission(page)
    await page.goto('/servers')
    const composer = page.getByRole('textbox', { name: 'Message #general', exact: true })
    await expect(composer).toBeVisible()
    await expect(composer).toHaveAttribute('placeholder', 'Message')
    const headerBefore = await page.locator('.chat-header').boundingBox()
    await page.clock.fastForward(120_001)
    await expect(page.getByRole('region', { name: 'Enable notifications' })).toHaveCount(0)
    expect(await page.locator('.chat-header').boundingBox()).toEqual(headerBefore)
    await page.getByRole('button', { name: 'Search in conversation' }).click()
    await expect(page.getByRole('region', { name: 'Enable notifications' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Close search' }).click()
    await composer.fill('Mobile composer remains usable')
    await expect(composer).toBeInViewport()
    await page.screenshot({ path: 'test-results/notification-prompt-mobile.png' })
    expect(await page.evaluate(() => Reflect.get(window, '__notificationRequests'))).toBe(0)
    await page.getByRole('button', { name: 'Open channel list', exact: true }).click()
    await enableNotificationsFromSettings(page)
    await expect(page.getByRole('region', { name: 'Enable notifications' })).toHaveCount(0)
    expect(await page.evaluate(() => Reflect.get(window, '__notificationRequests'))).toBe(1)
    expect(await page.evaluate(() => localStorage.getItem('voxpery-settings-push-enabled'))).toBe('1')
    expect(await page.evaluate(() => localStorage.getItem('voxpery-settings-push-explicit'))).toBe('1')
  })

  test('keeps hosted legal pages touch-scrollable on a phone viewport', async ({ page }) => {
    for (const path of ['/privacy', '/terms', '/kvkk']) {
      await page.goto(path)

      const scrollRegion = page.locator('.legal-page')
      await expect(scrollRegion).toBeVisible()
      await expectScrollable(scrollRegion)
      await expect.poll(async () => scrollRegion.evaluate((element) => (
        getComputedStyle(element).touchAction.includes('pan-y')
      ))).toBe(true)

      await scrollRegion.evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
      await expect.poll(async () => scrollRegion.evaluate((element) => (
        element.scrollTop + element.clientHeight >= element.scrollHeight - 1
      ))).toBe(true)
    }
  })

  test('keeps theme settings usable and persistent on a phone viewport', async ({ page }) => {
    const state = createMockCoreState({ friends: buildFriends(3) })
    await installMockCoreApi(page, state)
    await page.addInitScript(() => {
      localStorage.setItem('voxpery-settings-theme', 'light')
    })

    await page.goto('/social')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.getByRole('button', { name: 'View my profile', exact: true }).click()
    await page.getByRole('button', { name: 'Edit profile', exact: true }).click()
    const modal = page.locator('.user-settings-modal')
    await modal.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished))
    })
    expect(await modal.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize()! })
    await openSettingsSection(modal, 'Appearance')
    await expect(modal.getByRole('heading', { name: 'Appearance' })).toBeVisible()
    await expectNoHorizontalOverflow(modal)
    await modal.locator('.theme-option', { hasText: 'Dark' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await modal.getByRole('button', { name: /Custom/ }).click()
    const customThemeInput = modal.getByRole('textbox', { name: 'Custom theme hex color' })
    await customThemeInput.fill('#c9578f')
    await customThemeInput.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-custom-theme', 'true')
    await expect(page.locator('html')).toHaveAttribute('data-custom-theme-mode', 'dark')
    await modal.getByRole('button', { name: 'Use Emerald accent' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-custom-accent', 'true')
    await expect(modal.getByText('Background style', { exact: true })).toHaveCount(0)
    await expectNoHorizontalOverflow(modal)

    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-custom-theme', 'true')
    await expect(page.locator('html')).toHaveAttribute('data-custom-accent', 'true')
    await expect(page.locator('.support-dock')).not.toBeVisible()
  })

  test('steps back through the settings with the back button of a phone', async ({ page }) => {
    await installMockCoreApi(page, createMockCoreState())
    await page.goto('/social')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    const list = settings.getByRole('navigation', { name: 'Settings sections' })
    for (const row of await list.getByRole('button').all()) {
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }

    await openSettingsSection(settings, 'Appearance')
    await expect(settings.getByRole('heading', { name: 'Appearance' })).toBeVisible()
    await page.goBack()
    await expect(list.getByRole('button', { name: 'Appearance' })).toBeFocused()
    await page.goBack()
    await expect(settings).toHaveCount(0)
    await expect(page).toHaveURL(/\/social$/)

    // Closed another way, the window leaves nothing behind for the back button.
    const entries = () => page.evaluate(() => (window.history.state as { voxperyLayer?: number } | null)?.voxperyLayer ?? 0)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsSection(settings, 'Appearance')
    await settings.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(settings).toHaveCount(0)
    await expect.poll(entries).toBe(0)

    // An unsaved photo is asked about first.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsSection(settings, 'Profile')
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 64
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await settings.locator('input[type="file"]').setInputFiles({ name: 'square.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') })
    await expect(settings.getByRole('button', { name: 'Save photo' })).toBeEnabled()
    await page.goBack()
    await page.getByRole('dialog', { name: 'Save your new profile photo?' }).getByRole('button', { name: 'Discard' }).click()
    await expect(list).toBeVisible()
    await expect.poll(entries).toBe(1)
  })

  for (const width of [320, 390]) {
    for (const language of ['en', 'tr'] as const) {
      test(`keeps report actions and text size choices on a ${width} px screen (${language})`, async ({ page }) => {
        const say = (en: string, tr: string) => language === 'tr' ? tr : en
        const server = buildCoreServer()
        await page.setViewportSize({ width, height: 740 })
        await page.addInitScript((value) => localStorage.setItem('voxpery-settings-language', value), language)
        await installMockCoreApi(page, createMockCoreState({
          servers: [server],
          channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
          membersByServerId: { [server.id]: buildCoreMembers() },
        }))
        const expectButtonsInside = async (buttons: Locator, container: Locator) => {
          await expect(buttons.first()).toBeVisible()
          const bounds = (await container.boundingBox())!
          for (const button of await buttons.all()) {
            const box = (await button.boundingBox())!
            expect(box.x).toBeGreaterThanOrEqual(bounds.x)
            expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width)
            await button.click({ trial: true })
          }
        }

        await page.goto('/servers')
        await page.getByRole('button', { name: say('Open channel list', 'Kanal listesini aç'), exact: true }).click()
        await page.locator('.channel-header-server').click()
        await page.getByRole('menuitem', { name: say('Server settings', 'Sunucu ayarları'), exact: true }).click()
        const serverSettings = page.locator('.server-settings-window')
        await serverSettings.getByRole('button', { name: say('Safety', 'Güvenlik') }).click()
        await expectButtonsInside(serverSettings.locator('.report-card__buttons button'), serverSettings.locator('.settings-window__content'))
        await page.keyboard.press('Escape')
        await expect(serverSettings).toHaveCount(0)

        await page.goto('/social')
        await page.locator('.user-avatar-btn').click()
        await page.getByRole('button', { name: say('Edit profile', 'Profili düzenle'), exact: true }).click()
        const settings = page.locator('.user-settings-modal')
        await openSettingsSection(settings, say('Appearance', 'Görünüm'))
        await expectButtonsInside(settings.getByRole('radiogroup', { name: say('Message text size', 'Mesaj yazı boyutu') }).getByRole('radio'), settings)
      })
    }
  }

  for (const language of ['en', 'tr'] as const) {
    test(`keeps the status choices inside their buttons on narrow phones (${language})`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 })
      await installMockCoreApi(page, createMockCoreState())
      await page.addInitScript((value) => localStorage.setItem('voxpery-settings-language', value), language)
      await page.goto('/social')
      await page.getByRole('button', { name: language === 'tr' ? 'Ayarlar' : 'Settings', exact: true }).click()
      await openSettingsSection(page.locator('.user-settings-modal'), language === 'tr' ? 'Profil' : 'Profile')
      const buttons = page.locator('.settings-profile').getByRole('radio')
      await expect(buttons).toHaveCount(3)
      for (const width of [320, 360, 390, 430]) {
        await page.setViewportSize({ width, height: 740 })
        const clipped = await buttons.evaluateAll((all) => all.filter((button) => {
          const range = document.createRange()
          range.selectNodeContents(button)
          const [box, content, group] = [button.getBoundingClientRect(), range.getBoundingClientRect(), button.parentElement!.getBoundingClientRect()]
          return content.left < box.left + 4 || content.right > box.right - 4 || box.left < group.left - 1 || box.right > group.right + 1
        }).map((button) => button.textContent))
        expect(clipped, `${width}px`).toEqual([])
      }
    })
  }

  test('keeps profile photo editing usable at phone width without uploading on cancel', async ({ page }, testInfo) => {
    await installMockCoreApi(page, createMockCoreState())
    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/social')
    await page.getByRole('button', { name: 'View my profile', exact: true }).click()
    await page.getByRole('button', { name: 'Edit profile', exact: true }).click()
    const profile = page.locator('.settings-profile')
    const image = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 80
      canvas.height = 120
      canvas.getContext('2d')!.fillRect(0, 0, 80, 120)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await profile.locator('input[type="file"]').setInputFiles({
      name: 'portrait.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
    })
    const editor = profile.locator('.profile-avatar-editor')
    await expect(editor.getByRole('button', { name: 'Save photo' })).toBeEnabled()
    await expectNoHorizontalOverflow(page.locator('.user-settings-modal'))
    const stage = (await editor.locator('.profile-avatar-editor__stage').boundingBox())!
    const modal = (await page.locator('.user-settings-modal').boundingBox())!
    expect(stage.x).toBeGreaterThanOrEqual(modal.x)
    expect(stage.x + stage.width).toBeLessThanOrEqual(modal.x + modal.width)
    await editor.screenshot({ path: testInfo.outputPath('profile-photo-editor-mobile.png') })
    await editor.getByRole('button', { name: 'Cancel' }).click()
    await expect(editor).toHaveCount(0)
    await expect(profile.getByRole('button', { name: 'Change profile photo' })).toBeVisible()
  })

  test('keeps Social friends, requests, and DM entry usable on a phone viewport', async ({ page }) => {
    const state = createMockCoreState({
      friends: buildFriends(24),
      incomingRequests: buildRequests(18, 'incoming'),
      outgoingRequests: buildRequests(18, 'outgoing'),
    })
    await installMockCoreApi(page, state)

    await page.goto('/social')

    await expect(page.getByRole('button', { name: /Online/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /All/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add friend' })).toBeVisible()
    await expectNoHorizontalOverflow(page.locator('.shell-layout'))

    await page.getByRole('button', { name: /All/ }).click()
    const friendsScroller = page.locator('.home-friends-scroll').first()
    await expectScrollable(friendsScroller)
    await friendsScroller.evaluate((element) => element.scrollTo(0, element.scrollHeight))
    await expect(page.getByText('Friend 24')).toBeVisible()
    await expect(page.getByRole('button', { name: 'More actions for Friend 24' })).toBeVisible()

    await page.getByRole('button', { name: 'Message Friend 24' }).click()
    await expect(page).toHaveURL(/\/social\/dm/)
    await expect(page.getByPlaceholder('Message', { exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page.locator('.shell-layout'))

    await page.goto('/social')
    await page.getByRole('button', { name: /^Requests/ }).click()
    const requestsScroller = page.locator('.home-friends-scroll')
    await expectScrollable(requestsScroller)
    await requestsScroller.evaluate((element) => element.scrollTo(0, element.scrollHeight))
    await expect(page.getByText('Request Out 18')).toBeVisible()
    await expectNoHorizontalOverflow(page.locator('.shell-layout'))
  })

  test('keeps server channel chat, composer, and mobile member sheet usable', async ({ page }) => {
    const server = buildCoreServer()
    const channels = buildCoreChannels(server.id)
    const general = channels.find((channel) => channel.name === 'general')
    if (!general) throw new Error('Core channel fixture is incomplete.')
    general.name = 'general-community-updates-and-announcements'

    const state = createMockCoreState({
      servers: [server],
      channelsByServerId: { [server.id]: channels },
      membersByServerId: { [server.id]: buildCoreMembers() },
      messagesByChannelId: {
        [general.id]: [
          buildServerMessage(
            general.id,
            'Mobile smoke baseline message\n![gif](https://media.example.test/mobile.gif)',
            {
              id: 'mobile-media-reaction-message',
              created_at: new Date().toISOString(),
              attachments: [
                {
                  url: 'https://cdn.example.test/mobile.png',
                  type: 'image/png',
                  name: 'mobile.png',
                },
              ],
              reactions: [{ emoji: '👍', count: 1, reacted: false }],
            }
          ),
          buildServerMessage(general.id, 'Mobile consecutive reaction two', {
            id: 'mobile-reaction-two',
            created_at: new Date(Date.now() + 1_000).toISOString(),
            reactions: [{ emoji: '🎉', count: 1, reacted: false }],
          }),
          buildServerMessage(general.id, 'Mobile consecutive reaction three', {
            id: 'mobile-reaction-three',
            created_at: new Date(Date.now() + 2_000).toISOString(),
            reactions: [{ emoji: '❤️', count: 1, reacted: false }],
          }),
        ],
      },
    })
    await installMockCoreApi(page, state)

    await page.goto('/servers')

    const channelTitle = page.locator('.chat-header .channel-title')
    await expect(channelTitle).toHaveText('general-community-updates-and-announcements')
    await expect.poll(async () => channelTitle.evaluate((element) => {
      const style = getComputedStyle(element)
      return style.textOverflow === 'ellipsis'
        && style.whiteSpace === 'nowrap'
        && element.scrollWidth > element.clientWidth
    })).toBe(true)
    await expect(page.getByText('Mobile smoke baseline message')).toBeVisible()
    await expect(page.locator('.dm-attach-btn[title="Attach files"]')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Emoji and GIFs' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Browse GIFs' })).not.toBeVisible()
    await expectNoHorizontalOverflow(page.locator('.shell-layout'))

    await page.getByRole('button', { name: 'Emoji and GIFs' }).click()
    const expressionPicker = page.locator('.chat-emoji-picker')
    await expect(expressionPicker).toBeVisible()
    await expectNoHorizontalOverflow(expressionPicker)
    await expect.poll(async () => page.evaluate(() => {
      const pickerRect = document.querySelector('.chat-emoji-picker')?.getBoundingClientRect()
      const chatRect = document.querySelector('.chat-area')?.getBoundingClientRect()
      const inputRect = document.querySelector('.message-input-wrapper')?.getBoundingClientRect()
      if (!pickerRect || !chatRect || !inputRect) return false
      return pickerRect.left >= chatRect.left + 7
        && pickerRect.right <= chatRect.right - 7
        && pickerRect.top >= chatRect.top + 7
        && pickerRect.bottom <= inputRect.top + 1
    })).toBe(true)
    await expressionPicker.getByRole('tab', { name: 'GIF' }).click()
    await expect.poll(async () => page.locator('.chat-gif-grid').evaluate((element) => (
      element.scrollWidth <= element.clientWidth + 1
    ))).toBe(true)
    await expressionPicker.getByRole('tab', { name: 'Emoji' }).click()
    // Recently used, All and the nine Unicode groups of the full emoji list.
    await expect(page.getByRole('group', { name: 'Emoji categories' }).getByRole('button')).toHaveCount(11)
    await expect.poll(async () => page.locator('.chat-emoji-grid').evaluate((element) => (
      getComputedStyle(element).gridTemplateColumns.split(' ').every(width => parseFloat(width) >= 34)
    ))).toBe(true)
    await page.keyboard.press('Escape')

    const mediaRow = page.locator('[data-message-id="mobile-media-reaction-message"]')
    await expect(mediaRow.locator('.message-reactions')).toBeVisible()
    await mediaRow.getByRole('button', { name: 'More message actions' }).click()
    const mobileActionsMenu = page.getByRole('menu', { name: 'Message actions' })
    await expect(mobileActionsMenu).toBeVisible()
    expect(await mobileActionsMenu.evaluate((element) => element.parentElement === document.body)).toBe(true)
    await expect.poll(async () => mobileActionsMenu.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return rect.left >= 0
        && rect.top >= 0
        && rect.right <= window.innerWidth
        && rect.bottom <= window.innerHeight
    })).toBe(true)
    await mobileActionsMenu.getByRole('menuitem', { name: 'Add reaction' }).click()
    await expect(page.locator('.message-reaction-picker-portal')).toBeVisible()
    await page.getByRole('button', { name: 'thumbs up' }).click()
    await expect(mediaRow.locator('.message-reaction-btn')).toContainText('2')
    await expect.poll(async () =>
      mediaRow.locator('.chat-inline-gif-link, .dm-attachments, .message-reactions').evaluateAll(
        (elements) => elements.map((element) => element.className)
      )
    ).toEqual(['chat-inline-gif-link', 'dm-attachments', 'message-reactions'])
    const consecutiveReactionIds = [
      'mobile-media-reaction-message',
      'mobile-reaction-two',
      'mobile-reaction-three',
    ]
    const reactionBounds = await Promise.all(consecutiveReactionIds.map((messageId) =>
      page.locator(`[data-message-id="${messageId}"]`).boundingBox()
    ))
    expect(reactionBounds.every(Boolean)).toBe(true)
    expect(reactionBounds[0]!.y + reactionBounds[0]!.height).toBeLessThanOrEqual(reactionBounds[1]!.y + 1)
    expect(reactionBounds[1]!.y + reactionBounds[1]!.height).toBeLessThanOrEqual(reactionBounds[2]!.y + 1)

    // Short enough for one line with any system font, so the row height is the same everywhere.
    const content = `Smoke ${Date.now()}`
    const messageInput = page.getByPlaceholder('Message', { exact: true })
    await messageInput.fill(content)
    await messageInput.press('Enter')
    await expect(page.getByText(content)).toBeVisible()
    await expectVirtualMessageHeight(page.locator('.virtual-list-item', { hasText: content }), 46)
    expect(state.messagesByChannelId[general.id]?.some((message) => message.content === content)).toBe(true)

    const continuation = `Mobile smoke continuation ${Date.now()}`
    await messageInput.fill(continuation)
    await messageInput.press('Enter')
    await expect(page.getByText(continuation)).toBeVisible()
    const firstSentRow = page.locator('.virtual-list-item', { hasText: content })
    const continuationRow = page.locator('.virtual-list-item', { hasText: continuation })
    await expect.poll(async () => continuationRow.evaluate((element) => {
      const text = element.querySelector('.message-text')?.getBoundingClientRect()
      const row = element.getBoundingClientRect()
      return !!text && text.top >= row.top - 1 && text.bottom <= row.bottom + 1
    })).toBe(true)
    await expect.poll(async () => {
      const firstSentBounds = await firstSentRow.boundingBox()
      const continuationBounds = await continuationRow.boundingBox()
      if (!firstSentBounds || !continuationBounds) return false
      return firstSentBounds.y + firstSentBounds.height <= continuationBounds.y + 1
    }).toBe(true)
    expect(state.messagesByChannelId[general.id]?.some((message) => message.content === continuation)).toBe(true)

    await page.getByRole('button', { name: 'View members' }).click()
    const sheet = page.locator('.mobile-member-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet).toHaveAttribute('role', 'dialog')
    await expect(sheet.getByRole('heading', { name: 'Members' })).toBeVisible()
    await expect(sheet).toContainText('localuser')
    await expect(sheet).toContainText('Friend 01')
    await expectNoHorizontalOverflow(page.locator('.shell-layout'))
    await expect(sheet.getByRole('button', { name: 'Close members panel' })).toBeFocused()
    await expect(page.locator('.sidebar-resizer')).toHaveCount(0)
    const member = sheet.getByRole('button', { name: 'View profile for Friend 01' })
    await member.focus()
    await member.press('Shift+F10')
    const memberMenu = page.getByRole('menu', { name: 'Actions for Friend 01' })
    await expect(memberMenu).toBeVisible()
    expect(await memberMenu.evaluate(el => el.parentElement === document.body)).toBe(true)
    await expectNoHorizontalOverflow(memberMenu)
    await page.keyboard.press('Escape')
    await expect(memberMenu).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await expect(member).toBeFocused()
    await member.press('Enter')
    const profile = page.getByRole('dialog', { name: 'Friend 01' })
    await expect(profile).toBeVisible()
    await expect(profile.locator('.member-profile-avatar')).toHaveCSS('width', '88px')
    await expectNoHorizontalOverflow(profile)
    await page.keyboard.press('Escape')
    await expect(profile).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await expect(member).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  })
})

async function expectScrollable(locator: Locator) {
  await expect.poll(async () => {
    return locator.evaluate((element) => element.scrollHeight > element.clientHeight)
  }).toBe(true)
}

async function expectVirtualMessageHeight(locator: Locator, expectedHeight: number) {
  await expect.poll(async () => {
    return locator.evaluate((element) => Math.round(element.getBoundingClientRect().height))
  }).toBe(expectedHeight)
}

async function expectNoHorizontalOverflow(locator: Locator) {
  await expect.poll(async () => {
    return locator.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
  }).toBe(true)
}

test('Google callback errors preserve retry routes and the default destination', async ({ page }) => {
  await verifyGoogleLoginReturns(page)
})
