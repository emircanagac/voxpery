import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildFriends, createMockCoreState, installMockCoreApi } from './mock-core-api'

const THEMES = ['voxpery', 'dark', 'rose', 'light']
const server = buildCoreServer({ id: 'readable-server', name: 'Readable' })

async function openWithTheme(page: Page, theme: string) {
  const friends = buildFriends(24)
  await installMockCoreApi(page, createMockCoreState({
    friends,
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: buildCoreMembers() },
    dmChannels: friends.map((friend) => ({
      id: `dm-${friend.id}`,
      peer_id: friend.id,
      peer_username: friend.username,
      peer_avatar_url: null,
      peer_status: friend.status,
      last_message_at: null,
      unread_count: 0,
      pinned_at: null,
      is_pinned: false,
    })),
  }))
  await page.addInitScript((value) => localStorage.setItem('voxpery-settings-theme', value), theme)
}

/** Contrast of an element's text, or of its placeholder, against everything painted behind it. */
function contrast(page: Page, selector: string, pseudo?: '::placeholder') {
  return page.locator(selector).first().evaluate((element, pseudo) => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const parse = (color: string) => {
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = color
      context.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    const over = (top: number[], below: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + below[i] * (1 - top[3])).concat(1)
    const luminance = (color: number[]) => {
      const [r, g, b] = color.slice(0, 3).map((value) => {
        const channel = value / 255
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const layers: string[] = []
    for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor)
    const background = layers.reduce((below, layer) => over(parse(layer), below), [255, 255, 255, 1])
    const style = getComputedStyle(element, pseudo)
    const color = parse(style.color)
    color[3] *= Number(style.opacity)
    const [light, dark] = [luminance(over(color, background)), luminance(background)].sort((a, b) => b - a)
    return (light + 0.05) / (dark + 0.05)
  }, pseudo)
}

test.describe('readability in every theme', () => {
  for (const theme of THEMES) {
    test(`placeholders and stream notices are readable on ${theme}`, async ({ page }) => {
      await openWithTheme(page, theme)
      await page.goto(`/servers/${server.id}`)
      await page.getByRole('button', { name: 'Emoji and GIFs' }).click()
      await expect(page.locator('.chat-emoji-search input')).toBeVisible()
      expect(await contrast(page, '.chat-emoji-search input', '::placeholder')).toBeGreaterThanOrEqual(4.5)

      await page.locator('.main-content, main').first().evaluate((host) => {
        const fixture = document.createElement('div')
        fixture.id = 'stream-fixture'
        fixture.innerHTML = `
          <div class="screen-share-preview"><div class="screen-share-preview-paused">
            <div class="voice-stage-hidden-media-title">Your stream is still running</div>
            <div class="voice-stage-hidden-media-sub">Viewers see it as usual.</div>
            <button type="button" class="voice-stage-hidden-media-show">Show preview</button>
          </div></div>
          <div class="screen-share-preview"><video></video>
            <div class="voice-stage-picture-notice"><strong>No picture</strong><span>The shared window is minimized.</span></div>
            <div class="voice-stage-picture-notice voice-stage-picture-notice--frozen"><strong>Still picture</strong><span>It may be minimized.</span></div>
          </div>`
        host.append(fixture)
      })
      for (const text of [
        '.voice-stage-hidden-media-title',
        '.voice-stage-hidden-media-sub',
        '.voice-stage-hidden-media-show',
        '.voice-stage-picture-notice strong',
        '.voice-stage-picture-notice span',
        '.voice-stage-picture-notice--frozen strong',
        '.voice-stage-picture-notice--frozen span',
      ]) {
        expect(await contrast(page, `#stream-fixture ${text}`), text).toBeGreaterThanOrEqual(4.5)
      }
      expect(await page.locator('#stream-fixture video').evaluate((video) => getComputedStyle(video).backgroundColor)).toBe('rgb(0, 0, 0)')
    })
  }

  test('no direct message shows behind the desktop app link, and the last one stays reachable', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await openWithTheme(page, 'voxpery')
    await page.goto('/social')
    const dock = page.locator('.shell-app-prompt')
    await expect(dock).toBeVisible()
    const rows = page.locator('.social-dm-item')
    await expect(rows).toHaveCount(24)
    // Fully opaque from edge to edge of the list.
    expect(await dock.evaluate((element) => {
      const context = document.createElement('canvas').getContext('2d')!
      context.fillStyle = getComputedStyle(element).backgroundColor
      context.fillRect(0, 0, 1, 1)
      return context.getImageData(0, 0, 1, 1).data[3]
    })).toBe(255)
    const dockBox = (await dock.boundingBox())!
    const rowBox = (await rows.first().boundingBox())!
    expect(dockBox.x).toBeLessThanOrEqual(rowBox.x)
    expect(dockBox.x + dockBox.width).toBeGreaterThanOrEqual(rowBox.x + rowBox.width)

    await page.locator('.social-sidebar').evaluate((list) => { list.scrollTop = list.scrollHeight })
    const last = (await rows.last().boundingBox())!
    expect(last.y + last.height).toBeLessThanOrEqual(dockBox.y)
  })
})
