import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

const server = buildCoreServer({ id: 'festive-server', name: 'Festive' })

async function openAppOn(page: Page, date: string) {
  await page.clock.install({ time: new Date(date) })
  await installMockCoreApi(page, createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: buildCoreMembers() },
  }))
  await page.goto('/')
  await expect(page.locator('.shell-quick-switch-btn')).toBeVisible()
}

async function openAppearance(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
}

const drawings = (page: Page) => page.locator('.shell-topbar .topbar-event')

test.describe('decorations of the top bar', () => {
  test('come at New Year, cover no text or button and go when turned off', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openAppOn(page, '2026-12-31T12:00:00')
    await expect(drawings(page)).toHaveCount(4)
    for (const drawing of await drawings(page).all()) await expect(drawing).toHaveAttribute('aria-hidden', 'true')

    const box = async (selector: string) => (await page.locator(selector).boundingBox())!
    const brand = await box('.shell-brand')
    const search = await box('.shell-quick-switch-btn')
    const left = await box('.shell-left > .topbar-event--sides')
    const right = await box('.shell-topbar-right > .topbar-event--sides')
    expect(left.width).toBeGreaterThan(192)
    expect(left.x).toBeGreaterThanOrEqual(brand.x + brand.width)
    expect(left.x + left.width).toBeLessThanOrEqual(search.x)
    expect(right.x).toBeGreaterThanOrEqual(search.x + search.width)

    // A click on the snow is a click on the search box.
    await page.mouse.click(search.x + search.width / 2, search.y + 3)
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')

    await openAppearance(page)
    await expect(page.getByText('December 1 to January 15')).toBeVisible()
    const toggle = page.getByRole('switch', { name: 'Decorations' })
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await toggle.click()
    await expect(drawings(page)).toHaveCount(0)
    await page.reload()
    await expect(page.locator('.shell-quick-switch-btn')).toBeVisible()
    await expect(drawings(page)).toHaveCount(0)
  })

  test('go after January 15 in an app left open, with their setting', async ({ page }) => {
    await openAppOn(page, '2027-01-15T23:59:00')
    await expect(drawings(page)).toHaveCount(4)
    await page.clock.fastForward('02:00')
    await expect(drawings(page)).toHaveCount(0)
    await openAppearance(page)
    await expect(page.getByRole('heading', { name: 'Theme' })).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Decorations' })).toHaveCount(0)
  })

  test('light both sides of the search box or neither', async ({ page }) => {
    await openAppOn(page, '2026-12-31T12:00:00')
    await expect(drawings(page)).toHaveCount(4)
    // The version of a release; the name of a development build is longer than the logo's space.
    await page.locator('.shell-brand-release').evaluate((badge) => { badge.textContent = 'v1.10.0' })
    for (const app of ['browser', 'desktop']) {
      // The header of the desktop app, with its three window buttons.
      if (app === 'desktop') await page.locator('.shell-topbar').evaluate((topbar) => {
        topbar.classList.add('shell-topbar--desktop')
        const controls = '<div class="window-controls">' + '<button class="window-control"></button>'.repeat(3) + '</div>'
        topbar.querySelector('.shell-topbar-right')!.insertAdjacentHTML('beforeend', controls)
      })
      const lit = new Set<boolean>()
      for (let width = 700; width <= 1440; width += 10) {
        await page.setViewportSize({ width, height: 800 })
        const [left, right] = await page.locator('.topbar-event--sides').evaluateAll((elements) => (
          elements.map((element) => getComputedStyle(element, '::before').display !== 'none')
        ))
        expect(left, `${app} at ${width}px`).toBe(right)
        lit.add(left)
      }
      expect(lit.size).toBe(2)
    }
  })

  test('leave the lights out on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openAppOn(page, '2026-12-31T12:00:00')
    await expect(page.locator('.topbar-event--logo')).toBeVisible()
    for (const lights of await page.locator('.topbar-event--sides').all()) await expect(lights).toBeHidden()
  })
})
