import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  buildCoreAuditLog,
  buildCoreBans,
  buildCoreChannels,
  buildCoreMembers,
  buildCoreOnboardingGuide,
  buildCoreReports,
  buildCoreRoles,
  buildCoreRules,
  buildCoreServer,
  createMockCoreState,
  installMockCoreApi,
} from './mock-core-api'

const server = buildCoreServer({
  id: 'server-settings-core',
  name: 'Settings Guild',
  invite_code: 'settings-guild',
})
const channels = buildCoreChannels(server.id)

function createServerSettingsState() {
  return createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    serverRolesByServerId: { [server.id]: buildCoreRoles() },
    serverRulesByServerId: { [server.id]: buildCoreRules(server.id) },
    onboardingGuideByServerId: { [server.id]: buildCoreOnboardingGuide(server.id) },
    auditLogByServerId: { [server.id]: buildCoreAuditLog(server.id) },
    reportEntriesByServerId: { [server.id]: buildCoreReports(server.id) },
    banEntriesByServerId: { [server.id]: buildCoreBans() },
  })
}

async function openServerSettings(page: Page) {
  await page.goto('/servers')
  await page.getByTitle('Server menu').click()
  await page.getByRole('menuitem', { name: 'Server settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Server settings', exact: true })
  await expect(settings).toBeVisible()
  return settings
}

const openSection = (settings: Locator, name: string) => settings.locator('.settings-window__nav').getByRole('button', { name }).click()

async function expectFlatSettings(modal: Locator) {
  // The preview shows the invite page, which has a glow of its own.
  expect(await modal.evaluate(element => [element, ...element.querySelectorAll('*')].filter(node => !node.closest('.invite-server')).flatMap(node => {
    return ['', '::before', '::after'].map(pseudo => getComputedStyle(node, pseudo || null))
      .filter(style => /gradient\(/.test(style.backgroundImage) || style.backdropFilter !== 'none' || style.filter !== 'none')
      .map(() => node.className)
  }))).toEqual([])
}

test.describe('mocked server settings UI regressions', () => {
  test('contains server and channel dialog focus and restores the opener through nested confirmation', async ({ page }) => {
    await installMockCoreApi(page, createServerSettingsState())
    await page.setViewportSize({ width: 1920, height: 1080 })
    const settings = await openServerSettings(page)
    const close = settings.getByRole('button', { name: 'Close', exact: true })
    const first = settings.getByRole('button', { name: 'Overview' })
    await expect(first).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    expect(await settings.evaluate(el => el.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    await expect(page.locator('#root')).toHaveAttribute('inert', '')
    await settings.getByLabel('Server name').fill('Unsaved test name')
    await close.click()
    const confirm = page.getByRole('dialog', { name: 'Discard changes?', exact: true })
    await expect(confirm.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
    await expect(settings.locator('..')).toHaveAttribute('inert', '')
    await page.keyboard.press('Escape')
    await expect(close).toBeFocused()
    await expect(settings.locator('..')).not.toHaveAttribute('inert')
    await close.click()
    await confirm.getByRole('button', { name: 'Discard changes', exact: true }).click()
    await expect(page.getByTitle('Server menu')).toBeFocused()
    await expect(page.locator('#root')).not.toHaveAttribute('inert')

    const create = page.getByRole('button', { name: 'Create channel in GENERAL', exact: true })
    await create.click()
    const dialog = page.getByRole('dialog', { name: 'Create a channel', exact: true })
    await expect(dialog.getByPlaceholder('e.g. general')).toBeFocused()
    // The create button waits for a name.
    await dialog.getByRole('button', { name: 'Close', exact: true }).focus()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(create).toBeFocused()
    const channel = page.locator('.channel-item', { hasText: channels[0].name }).first()
    await channel.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit channel', exact: true }).click()
    const edit = page.getByRole('dialog', { name: 'Edit Channel', exact: true })
    await expect(edit.getByPlaceholder('new-channel-name')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(edit.getByRole('button', { name: 'Save', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    expect(await page.locator('body').evaluate(el => document.activeElement !== el)).toBe(true)
    await expect(page.locator('#root')).not.toHaveAttribute('inert')
  })

  test('keeps every server settings panel scrollable with long raid history', async ({ page }, testInfo) => {
    const viewport = { width: 1024, height: 600 }
    const state = createServerSettingsState()
    state.raidEventEntriesByServerId[server.id] = Array.from({ length: 24 }, (_, index) => ({
      id: `raid-${index}`, server_id: server.id, event_type: 'message_burst', user_id: 'user-local', username: 'localuser',
      channel_id: channels[0].id, channel_name: channels[0].name, created_at: '2026-10-02T00:34:31Z', metadata: { message_count: 12 + index, window_seconds: 10, detail: 'Long metadata '.repeat(20) },
    }))
    await installMockCoreApi(page, state)
    await page.setViewportSize(viewport)
    await openServerSettings(page)
    const settings = page.getByRole('dialog', { name: 'Server settings', exact: true })
    const content = settings.locator('.settings-window__content')
    const fits = () => content.evaluate(el => el.scrollWidth <= el.clientWidth + 1)
    const rect = (await settings.boundingBox())!
    for (const label of ['Overview', 'Roles', 'Community', 'Bots', 'Audit Log', 'Safety', 'Danger Zone']) {
      await openSection(settings, label)
      await expect(settings.getByRole('heading', { name: label, exact: true, level: 2 })).toBeVisible()
      await expectFlatSettings(settings)
      expect(await fits()).toBe(true)
      expect((await settings.boundingBox())!.height).toBeCloseTo(rect.height, 2)
    }
    await openSection(settings, 'Safety')
    const events = content.locator('.raid-row')
    await expect(events).toHaveCount(24)
    const event = events.first()
    await expect(event.getByText('Message burst detected', { exact: true })).toBeVisible()
    await expect(event.getByText('12 messages in 10 seconds', { exact: true })).toBeVisible()
    await expect(event.locator('pre')).not.toBeVisible()
    await event.getByText('Event details', { exact: true }).click()
    await expect(event.locator('pre')).toBeVisible()
    await event.getByText('Event details', { exact: true }).click()
    await content.hover()
    await page.mouse.wheel(0, 20000)
    await expect(events.last()).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath('raid-history-scroll.png') })
    for (const label of ['AutoMod', 'Bans', 'Reports']) {
      await settings.getByRole('tab', { name: label }).click()
      await expect(settings.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true')
      expect(await fits()).toBe(true)
      await expectFlatSettings(settings)
    }
  })

  test('creates a bot and shows its token once', async ({ page }, testInfo) => {
    await installMockCoreApi(page, createServerSettingsState())
    const settings = await openServerSettings(page)
    await openSection(settings, 'Bots')
    await expect(settings.getByText('No bots yet.')).toBeVisible()
    await settings.getByLabel('Bot username').fill('helper')
    await settings.getByRole('button', { name: 'Create bot' }).click()
    await expect(settings.getByText(/^vxb_/)).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Delete helper' })).toBeVisible()
    await expectFlatSettings(settings)
    await page.screenshot({ path: testInfo.outputPath('bots.png') })
    await settings.getByRole('button', { name: 'Done' }).click()
    await expect(settings.getByText(/^vxb_/)).toHaveCount(0)
  })

  test('shows a regular member the server and its invite link, and nothing to edit', async ({ page }) => {
    const memberServer = buildCoreServer({ id: 'member-server', owner_id: 'someone-else' })
    const state = createMockCoreState({
      servers: [memberServer],
      channelsByServerId: { [memberServer.id]: buildCoreChannels(memberServer.id) },
      membersByServerId: { [memberServer.id]: buildCoreMembers() },
      serverPermissionsByServerId: { [memberServer.id]: 0 },
    })
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await page.getByTitle('Server menu').click()
    await page.getByRole('menuitem', { name: 'Server settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Server information', exact: true })
    await expect(settings.locator('.server-profile-card').getByText(memberServer.name)).toBeVisible()
    await expect(settings.getByText('2 members')).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Copy link' })).toBeVisible()
    await expect(settings.locator('.settings-window__nav').getByRole('button')).toHaveText(['Overview'])
    // Name and description are plain text, not disabled inputs that look editable.
    await expect(settings.getByRole('textbox')).toHaveCount(0)
    await expect(settings.getByRole('button', { name: /Reset|Save|icon/ })).toHaveCount(0)
  })

  test('shows a moderator the tools of their permissions only', async ({ page }) => {
    const guild = buildCoreServer({ id: 'moderated', owner_id: 'someone-else' })
    const state = createMockCoreState({
      servers: [guild],
      channelsByServerId: { [guild.id]: buildCoreChannels(guild.id) },
      membersByServerId: { [guild.id]: buildCoreMembers() },
      // Ban members and manage messages, without the audit log.
      serverPermissionsByServerId: { [guild.id]: (1 << 5) | (1 << 8) },
    })
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await page.getByTitle('Server menu').click()
    await page.getByRole('menuitem', { name: 'Server settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Server settings', exact: true })
    await expect(settings.locator('.settings-window__nav').getByRole('button')).toHaveText(['Overview', 'Safety1'])
    await openSection(settings, 'Safety')
    await expect(settings.getByRole('tab')).toHaveText([/Reports/, /AutoMod/, /Bans/])
    await expect(settings.getByRole('button', { name: 'Mark as resolved' })).toBeVisible()
  })

  test('copies the invite link from the server menu without opening settings', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const memberServer = buildCoreServer({ id: 'member-server', owner_id: 'someone-else' })
    const state = createMockCoreState({
      servers: [memberServer],
      channelsByServerId: { [memberServer.id]: buildCoreChannels(memberServer.id) },
      membersByServerId: { [memberServer.id]: buildCoreMembers() },
      serverPermissionsByServerId: { [memberServer.id]: 0 },
    })
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    const trigger = page.getByTitle('Server menu')
    await trigger.click()
    await expect(page.getByRole('menuitem')).toHaveText(['Invite people', 'Server settings'])
    await page.getByRole('menuitem', { name: 'Invite people' }).click()
    const panel = page.getByRole('dialog', { name: 'Invite people' })
    const link = await panel.getByRole('textbox', { name: 'Invite link' }).inputValue()
    expect(link).toContain(`/invite/${memberServer.invite_code}`)
    await panel.getByRole('button', { name: 'Copy' }).click()
    await expect(panel.getByRole('button', { name: 'Copied' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link)
    await expect(page.getByRole('dialog', { name: 'Server settings' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test('keeps the server menu inside the channel sidebar and the invite panel readable beside it', async ({ page }) => {
    const viewport = { width: 960, height: 720 }
    const state = createServerSettingsState()
    await installMockCoreApi(page, state)
    await page.setViewportSize(viewport)
    await page.goto('/servers')
    const sidebar = page.locator('.channel-sidebar')
    const inside = async (selector: string) => {
      const [box, bounds] = await Promise.all([page.locator(selector).boundingBox(), sidebar.boundingBox()])
      expect(box!.x).toBeGreaterThanOrEqual(bounds!.x)
      expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width)
    }
    await page.getByTitle('Server menu').click()
    await inside('.menu')
    await page.getByRole('menuitem', { name: 'Invite people' }).click()
    const panel = page.getByRole('dialog', { name: 'Invite people' })
    await expect(panel.getByRole('button', { name: 'Copy' })).toBeVisible()
    // The panel may reach over the chat, which its texts need; nothing of it is cut or covered.
    const [box, bounds] = [(await panel.boundingBox())!, (await sidebar.boundingBox())!]
    expect(box.x).toBeGreaterThanOrEqual(bounds.x)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
    expect(await panel.evaluate((element) => {
      const { right, top } = element.getBoundingClientRect()
      const onTop = element.contains(document.elementFromPoint(right - 4, top + 20))
      const cut = [...element.querySelectorAll<HTMLElement>('h2, h3, strong, span, button')].filter((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflow === 'hidden')
      return { onTop, cut: cut.map((part) => part.textContent) }
    })).toEqual({ onTop: true, cut: [] })
  })

  test('keeps the member profile dialog aligned with the active theme', async ({ page }) => {
    const state = createServerSettingsState()
    const friend = state.membersByServerId[server.id]?.find((member) => member.user_id === 'friend-01')
    if (!friend) throw new Error('Missing profile fixture member')
    friend.about_me = 'Testing the profile theme surface.'
    friend.roles = ['Community member']
    await installMockCoreApi(page, state)
    await page.addInitScript(() => localStorage.setItem('voxpery-settings-theme', 'dark'))

    await page.goto('/servers')
    await page.locator('.member-item', { hasText: 'Friend 01' }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Profile' }).click()
    const profileDialog = page.getByRole('dialog', { name: 'Friend 01' })
    await expect(profileDialog).toBeVisible()

    const dark = await readMemberProfileThemeSnapshot(profileDialog)
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    const light = await readMemberProfileThemeSnapshot(profileDialog)

    expect(dark.popoutBackground).not.toBe(light.popoutBackground)
    expect(dark.sectionColor).not.toBe(light.sectionColor)
    expect(dark.sectionBorder).not.toBe(light.sectionBorder)
    expect(dark.badgeBackground).not.toBe(light.badgeBackground)
    expect(dark.popoutBorder).not.toBe(light.popoutBorder)
  })

  test('keeps server settings surfaces aligned with the active theme', async ({ page }) => {
    const state = createServerSettingsState()
    await installMockCoreApi(page, state)
    await page.addInitScript(() => localStorage.setItem('voxpery-settings-theme', 'dark'))

    const modal = await openServerSettings(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    const dark = await readSettingsThemeSnapshot(modal)
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    const light = await readSettingsThemeSnapshot(modal)

    expect(dark.overlayBackground).not.toBe(light.overlayBackground)
    expect(dark.modalBackground).not.toBe(light.modalBackground)
    expect(dark.navigationBackground).not.toBe(light.navigationBackground)
    expect(dark.activeNavigationBackground).not.toBe(light.activeNavigationBackground)
    expect(dark.inputBackground).not.toBe(light.inputBackground)
  })

  test('opens server settings and saves overview profile changes', { tag: '@core' }, async ({ page }) => {
    const state = createServerSettingsState()
    await installMockCoreApi(page, state)

    const settings = await openServerSettings(page)
    await settings.getByLabel('Server name').fill('Renamed Guild')
    await settings.getByLabel('Description').fill('A tested settings surface.')
    // What people will see on the invite page follows the typing.
    const preview = settings.getByRole('region', { name: 'Preview on the invite page' })
    await expect(preview).toContainText('Renamed Guild')
    await expect(preview).toContainText('A tested settings surface.')
    await settings.getByRole('button', { name: 'Save changes' }).click()

    await expect(settings.locator('.settings-window__identity')).toContainText('Renamed Guild')
    await expect(settings.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    expect(state.serverUpdateCount).toBe(1)
    expect(state.servers.find((item) => item.id === server.id)?.name).toBe('Renamed Guild')
    expect(state.servers.find((item) => item.id === server.id)?.description).toBe('A tested settings surface.')
  })

  test('limits the server name and keeps long names inside the settings navigation', async ({ page }) => {
    const longName = 'L'.repeat(100)
    const longServer = { ...server, name: longName }
    const state = createServerSettingsState()
    state.servers = [longServer]
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1440, height: 900 })

    const settings = await openServerSettings(page)
    await expect(settings.getByLabel('Server name')).toHaveAttribute('maxlength', '100')
    await expect(settings.getByText('100/100')).toBeVisible()
    expect(await settings.locator('.settings-window__content').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)

    const overflow = await settings.locator('.settings-window__nav').evaluate((nav) => {
      const title = nav.querySelector<HTMLElement>('.settings-window__identity strong')!
      return { nav: nav.getBoundingClientRect().right, title: title.getBoundingClientRect().right, clipped: title.scrollWidth > title.clientWidth }
    })
    expect(overflow.title).toBeLessThanOrEqual(overflow.nav)
    expect(overflow.clipped).toBe(true)
  })

  test('steps back from a role to the roles on a phone', async ({ page }) => {
    await installMockCoreApi(page, createServerSettingsState())
    await page.setViewportSize({ width: 390, height: 760 })
    await page.goto('/servers')
    await page.getByRole('button', { name: 'Open channel list', exact: true }).click()
    await page.locator('.channel-header-server').click()
    await page.getByRole('menuitem', { name: 'Server settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Server settings', exact: true })
    await settings.getByRole('button', { name: 'Roles' }).click()
    const role = settings.getByRole('button', { name: /^Moderator/ })
    await role.click()
    await expect(settings.getByRole('heading', { level: 2 })).toHaveText('Moderator')
    await settings.getByLabel('Role name').fill('Keeper')
    await page.goBack()
    const discard = page.getByRole('dialog', { name: 'Discard changes?' })
    await discard.getByRole('button', { name: 'Cancel' }).click()
    await expect(settings.getByLabel('Role name')).toHaveValue('Keeper')
    await page.goBack()
    await discard.getByRole('button', { name: 'Discard changes' }).click()
    await expect(settings.getByRole('heading', { level: 2 })).toHaveText('Roles')
    await role.click()
    await settings.getByRole('button', { name: 'Back to Roles' }).click()
    await expect(role).toBeVisible()
    // The page's own back button takes its history entry out a moment later.
    await expect.poll(() => page.evaluate(() => (history.state as { voxperyLayer?: number }).voxperyLayer)).toBe(2)
    await page.goBack()
    await expect(settings.getByRole('heading', { level: 2 })).toHaveText('Server settings')
    await page.goBack()
    await expect(settings).toHaveCount(0)
    await expect(page).toHaveURL(/\/servers/)
  })

  test('explains why the only category with channels cannot be deleted', async ({ page }) => {
    const state = createServerSettingsState()
    state.channelsByServerId[server.id] = channels.map((channel) => ({ ...channel, category: 'GENERAL' }))
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    await page.locator('.channel-category-btn').filter({ hasText: 'GENERAL' }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete Category' }).click()

    const dialog = page.getByRole('dialog', { name: 'Delete category' })
    await expect(dialog).toContainText('GENERAL is the only category')
    await expect(dialog).not.toContainText('will be moved to')
    await expect(dialog.getByRole('button', { name: 'Delete Category' })).toBeDisabled()
  })

  test('creates, edits, and deletes roles from the Roles tab', { tag: '@core' }, async ({ page }) => {
    const state = createServerSettingsState()
    await installMockCoreApi(page, state)

    const settings = await openServerSettings(page)
    await openSection(settings, 'Roles')
    const list = settings.getByRole('group', { name: 'Roles' })
    await expect(list.getByRole('button')).toHaveCount(3)

    await list.getByRole('button', { name: 'New role' }).click()
    await expect(settings.getByRole('button', { name: 'Delete role' })).toHaveCount(0)
    await settings.getByLabel('Role name').fill('Event Host')
    await settings.getByRole('button', { name: 'Purple' }).click()
    await settings.getByRole('switch', { name: 'Manage messages' }).click()
    await settings.getByRole('button', { name: 'Create role' }).click()

    await expect(list.getByRole('button', { name: 'Event Host' })).toHaveAttribute('aria-current', 'true')
    expect(state.serverRolesByServerId[server.id].some((role) => role.name === 'Event Host')).toBe(true)

    // The new role stays open in the editor, so its permissions can be set right away.
    await expect(settings.getByLabel('Role name')).toHaveValue('Event Host')
    await expect(settings.getByRole('switch', { name: 'Manage messages' })).toBeChecked()
    await settings.getByLabel('Role name').fill('Event Lead')

    // Another role does not throw the change away without asking.
    await list.getByRole('button', { name: 'Moderator' }).click()
    const discard = page.getByRole('dialog', { name: 'Discard changes?' })
    await discard.getByRole('button', { name: 'Cancel' }).click()
    await expect(settings.getByLabel('Role name')).toHaveValue('Event Lead')
    await settings.getByRole('button', { name: 'Save role' }).click()
    await expect(list.getByRole('button', { name: 'Event Lead' })).toBeVisible()

    // Full admin turns every other permission on, and gives them back as they were.
    await settings.getByRole('switch', { name: 'Full admin' }).click()
    await expect(settings.getByRole('switch', { name: 'Ban members' })).toBeChecked()
    await expect(settings.getByRole('switch', { name: 'Ban members' })).toBeDisabled()
    await settings.getByRole('switch', { name: 'Full admin' }).click()
    await expect(settings.getByRole('switch', { name: 'Ban members' })).not.toBeChecked()
    await expect(settings.getByRole('switch', { name: 'Manage messages' })).toBeChecked()

    await settings.getByRole('button', { name: 'Delete role' }).click()
    await page.getByRole('dialog', { name: 'Delete role' }).getByRole('button', { name: 'Delete role' }).click()

    await expect(list.getByRole('button', { name: 'Event Lead' })).toHaveCount(0)
    expect(state.serverRolesByServerId[server.id].some((role) => role.name === 'Event Lead')).toBe(false)
  })

  test('keeps community, audit, and safety settings tabs wired to data', async ({ page }) => {
    const state = createServerSettingsState()
    state.auditLogByServerId[server.id].unshift({
      id: 'audit-voice-move',
      at: new Date(Date.UTC(2026, 0, 5, 10)).toISOString(),
      actor_id: 'user-local',
      server_id: server.id,
      action: 'voice_member_move',
      resource_type: 'member',
      resource_id: 'friend-01',
      channel_id: `${server.id}-voice-support`,
      reason: 'Moved after a warning',
      details: {
        source_channel_name: 'General',
        destination_channel_name: 'Support',
      },
      actor_username: 'localuser',
      resource_username: 'Friend 01',
      channel_name: 'Support',
    })
    await installMockCoreApi(page, state)

    const settings = await openServerSettings(page)
    await openSection(settings, 'Community')
    await settings.getByLabel('Title').fill('Welcome, testers')
    await settings.getByLabel('Text', { exact: true }).fill('Start in general.')
    const preview = settings.getByRole('region', { name: 'What a new member sees' })
    await expect(preview).toContainText('Welcome, testers')
    await expect(preview).toContainText('Start in general.')
    await settings.getByRole('button', { name: 'Save guide' }).click()
    await expect(settings.getByRole('button', { name: 'Save guide' })).toBeDisabled()
    expect(state.onboardingUpdateCount).toBe(1)
    expect(state.onboardingGuideByServerId[server.id].title).toBe('Welcome, testers')

    const rules = settings.getByRole('region', { name: 'Rules' })
    await rules.getByRole('button', { name: 'Add rule' }).click()
    await rules.getByRole('textbox').fill('Keep channels readable.')
    await rules.getByRole('button', { name: 'Add rule' }).click()
    const newRule = rules.getByRole('listitem').filter({ hasText: 'Keep channels readable.' })
    await expect(newRule).toBeVisible()
    expect(state.serverRulesByServerId[server.id].some((rule) => rule.rule_text === 'Keep channels readable.')).toBe(true)

    // Deleting a rule asks first, like deleting a message, channel or role.
    await newRule.getByRole('button', { name: 'Delete rule 2' }).click()
    const deleteRuleDialog = page.getByRole('dialog', { name: 'Delete rule' })
    await expect(deleteRuleDialog).toContainText('Delete rule 2?')
    await deleteRuleDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(deleteRuleDialog).toHaveCount(0)
    await expect(newRule).toBeVisible()
    await newRule.getByRole('button', { name: 'Delete rule 2' }).click()
    await deleteRuleDialog.getByRole('button', { name: 'Delete rule' }).click()
    await expect(newRule).toHaveCount(0)
    await expect(rules.getByRole('listitem')).toHaveCount(1)

    await openSection(settings, 'Audit Log')
    await expect(settings.getByText('localuser updated the server settings')).toBeVisible()
    await expect(settings.getByText('localuser moved Friend 01 from General to Support')).toBeVisible()
    await expect(settings.getByText('Moved after a warning')).toBeVisible()
    await settings.getByLabel('Filter audit log by action').selectOption('voice_member_move')
    await expect(settings.getByText('localuser updated the server settings')).toHaveCount(0)
    await expect(settings.getByText('localuser moved Friend 01')).toBeVisible()
    await settings.getByLabel('Filter audit log by action').selectOption('')
    await expect(settings.getByText('localuser updated the server settings')).toBeVisible()

    // The menu counts the open reports; a resolved one leaves the count and stays readable.
    const badge = settings.getByRole('img', { name: '1 open report' })
    await expect(badge).toBeVisible()
    await openSection(settings, 'Safety')
    await settings.getByRole('button', { name: 'Mark as resolved' }).click()
    await expect(badge).toHaveCount(0)
    await expect(settings.getByText('No open reports.')).toBeVisible()
    await settings.getByText('Resolved reports').click()
    await expect(settings.locator('.report-card').getByText('Friend 01', { exact: true })).toBeVisible()

    await settings.getByRole('tab', { name: 'Bans' }).click()
    await expect(settings.getByText('Banned User', { exact: true })).toBeVisible()
    await settings.getByRole('button', { name: 'Unban' }).click()
    await expect(settings.getByText('Banned User', { exact: true })).toBeHidden()
  })

  test('crops a new server icon in the editor and saves it only from Save photo', async ({ page }, testInfo) => {
    const state = createServerSettingsState()
    await installMockCoreApi(page, state)
    await page.setViewportSize({ width: 1366, height: 900 })
    const settings = await openServerSettings(page)
    const picture = settings.locator('.server-profile-form .server-profile-icon img')
    const source = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 120
      canvas.height = 80
      const context = canvas.getContext('2d')!
      context.fillStyle = '#e64040'
      context.fillRect(0, 0, 60, 80)
      context.fillStyle = '#347ae8'
      context.fillRect(60, 0, 60, 80)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    const file = { name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(source, 'base64') }

    // Choosing a photo opens the editor without changing the icon.
    await settings.locator('input[type="file"]').setInputFiles(file)
    const editor = settings.locator('.profile-avatar-editor')
    await expect(editor.getByRole('button', { name: 'Save photo' })).toBeEnabled()
    await expect(settings.getByRole('button', { name: 'Change server icon' })).toHaveCount(0)
    expect(state.serverUpdateCount).toBe(0)
    await expect(settings).toHaveCSS('opacity', '1')
    await page.screenshot({ path: testInfo.outputPath('server-icon-editor.png') })

    // Cancel keeps the current icon.
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(editor).toHaveCount(0)
    await expect(settings.getByRole('button', { name: 'Change server icon' })).toBeVisible()
    await expect(picture).toHaveCount(0)
    expect(state.serverUpdateCount).toBe(0)

    // Closing settings with an open editor asks before discarding the photo.
    await settings.locator('input[type="file"]').setInputFiles(file)
    await expect(editor.getByRole('button', { name: 'Save photo' })).toBeEnabled()
    await settings.getByRole('button', { name: 'Close', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: 'Discard changes?', exact: true })
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(editor).toBeVisible()

    // Save photo stores the cropped square icon.
    await editor.getByRole('button', { name: 'Save photo' }).click()
    await expect(editor).toHaveCount(0)
    expect(state.serverUpdateCount).toBe(1)
    const iconUrl = state.servers[0].icon_url ?? ''
    expect(iconUrl).toMatch(/^data:image\/(webp|png);base64,/)
    await expect(picture).toBeVisible()
    const size = await page.evaluate(async (url) => {
      const image = new Image()
      image.src = url
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    }, iconUrl)
    expect(size).toEqual([512, 512])
  })
  test('resets the invite link after asking and shows the new one', { tag: '@core' }, async ({ page }) => {
    const state = createServerSettingsState()
    await installMockCoreApi(page, state)
    const settings = await openServerSettings(page)
    const invite = settings.getByRole('region', { name: 'Invite people' })
    const question = page.getByRole('dialog', { name: 'Reset invite link' })
    await expect(invite.locator('code')).toContainText('/invite/settings-guild')

    // The first click only asks; cancelling leaves the link alone.
    await invite.getByRole('button', { name: 'Reset link' }).click()
    await expect(question).toContainText('stop working right away')
    await question.getByRole('button', { name: 'Cancel' }).click()
    expect(state.servers[0].invite_code).toBe('settings-guild')

    await invite.getByRole('button', { name: 'Reset link' }).click()
    await question.getByRole('button', { name: 'Reset link' }).click()
    await expect(invite.locator('code')).toContainText('/invite/settings-guild-rotated')
    expect(state.servers[0].invite_code).toBe('settings-guild-rotated')
  })
  test('drops a server at once when this account is removed from it', { tag: '@core' }, async ({ page }) => {
    const other = buildCoreServer({ id: 'server-remaining', name: 'Remaining Guild', invite_code: 'remaining-guild' })
    const state = createServerSettingsState()
    state.servers.push(other)
    state.channelsByServerId[other.id] = buildCoreChannels(other.id)
    state.membersByServerId[other.id] = buildCoreMembers()
    await installMockCoreApi(page, state)
    await page.goto('/servers')
    const icon = (id: string) => page.locator(`.server-icon[data-server-id="${id}"]`)
    await icon(server.id).click()
    await expect(page.locator('.chat-messages')).toBeVisible()

    // A kick, ban or leave on another device arrives as MemberLeft for this account. The
    // server list no longer includes the server, and the app also reloads that list.
    state.servers = state.servers.filter(entry => entry.id !== server.id)
    const serverListReload = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/servers' && response.request().method() === 'GET')
    await page.evaluate(({ serverId, userId }) => {
      const sockets = (window as unknown as { __mockSockets?: Array<{ onmessage: ((event: MessageEvent) => void) | null }> }).__mockSockets ?? []
      const data = JSON.stringify({ type: 'MemberLeft', data: { server_id: serverId, user_id: userId } })
      sockets.forEach(socket => socket.onmessage?.(new MessageEvent('message', { data })))
    }, { serverId: server.id, userId: state.user.id })

    await expect(icon(server.id)).toHaveCount(0)
    await expect(icon(other.id)).toHaveClass(/active/)
    await expect(page.getByTitle('Server menu')).toHaveText(other.name)
    await serverListReload
    await expect(icon(server.id)).toHaveCount(0)
  })
})

async function readSettingsThemeSnapshot(modal: Locator) {
  return modal.evaluate((element) => {
    const styleOf = (selector: string) => {
      const target = element.querySelector(selector)
      if (!target) throw new Error(`Missing settings theme target: ${selector}`)
      return getComputedStyle(target)
    }

    return {
      overlayBackground: getComputedStyle(element.parentElement ?? element).backgroundColor,
      modalBackground: getComputedStyle(element).backgroundColor,
      navigationBackground: styleOf('.settings-window__nav').background,
      activeNavigationBackground: styleOf('.settings-nav-item[aria-current="true"]').background,
      inputBackground: styleOf('.settings-input').backgroundColor,
    }
  })
}

async function readMemberProfileThemeSnapshot(popout: Locator) {
  return popout.evaluate((element) => {
    const section = element.querySelector('.member-profile-note')
    const badge = element.querySelector('.member-profile-badge')
    if (!section || !badge) throw new Error('Missing member profile theme target')

    const popoutStyle = getComputedStyle(element)
    return {
      popoutBackground: popoutStyle.background,
      popoutBorder: popoutStyle.borderColor,
      sectionColor: getComputedStyle(section).color,
      sectionBorder: getComputedStyle(section).borderTopColor,
      badgeBackground: getComputedStyle(badge).background,
    }
  })
}
