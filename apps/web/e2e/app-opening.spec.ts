import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, createMockCoreState, installMockCoreApi } from './mock-core-api'

const PARTS = ['.shell-topbar', '.unified-sidebar', '.channel-sidebar', '.chat-area', '.chat-header', '.member-sidebar', '.social-sidebar', '.home-main', '.home-side', '.left-bottom-panel']

for (const path of ['/servers', '/social']) {
  test(`${path} opens in its own layout and nothing moves when the content arrives`, async ({ page }) => {
    const server = buildCoreServer()
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await installMockCoreApi(page, createMockCoreState({
      servers: [server],
      friends: buildFriends(2),
      channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
      membersByServerId: { [server.id]: buildCoreMembers() },
    }))
    // The first visit leaves the profile that later starts are drawn for.
    await page.goto(path)
    const settings = page.locator('.left-bottom-panel').getByRole('button').first()
    await expect(settings).toBeVisible()

    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    await page.route('**/api/auth/session', async (route) => {
      await held
      await route.fallback()
    })
    await page.reload({ waitUntil: 'commit' })

    const skeleton = page.locator('.app-skeleton')
    await expect(skeleton.locator('.skeleton').first()).toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Loading…')
    expect(await skeleton.locator('.skeleton').first().evaluate((element) => getComputedStyle(element).animationName)).toBe('none')
    const boxes = () => page.evaluate((parts) => parts.map((part) => {
      const box = document.querySelector(part)?.getBoundingClientRect()
      return `${part} ${box?.width ? [box.x, box.y, box.width, box.height].map(Math.round).join(' ') : 'absent'}`
    }), PARTS)
    const before = await boxes()

    release()
    await expect(settings).toBeVisible()
    await expect(page.locator('.app-skeleton, .skeleton')).toHaveCount(0)
    expect(await boxes()).toEqual(before)
  })
}
