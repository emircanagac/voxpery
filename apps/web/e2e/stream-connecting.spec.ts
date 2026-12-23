import { expect, test, type Page } from '@playwright/test'
import { createMockCoreState, installMockCoreApi } from './mock-core-api'

async function mountLostFirstPackets(page: Page, attached: boolean) {
  await installMockCoreApi(page, createMockCoreState())
  await page.goto('/social')
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  return page.evaluateHandle(async (options) => {
    const path = '/e2e/stream-connecting-fixture.tsx'
    const { mountLostFirstPackets } = await import(path)
    return await mountLostFirstPackets(options) as MediaStreamTrack
  }, { attached })
}

test('@core a watched stream whose first packets were lost still gets its picture', async ({ page }) => {
  await mountLostFirstPackets(page, true)
  const tile = page.locator('#stream-connecting-fixture .remote-screen-preview')
  await expect(tile.getByText('Connecting to stream')).toBeVisible()
  await expect(tile.getByRole('button', { name: 'Stop watching' }).first()).toBeVisible()

  await expect(tile.getByText('Connecting to stream')).toBeHidden({ timeout: 15_000 })
  await expect.poll(() => tile.locator('video').evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0)
})

// Why the stage attaches the video before the picture arrives: LiveKit asks for nothing without it.
test('a stream that nothing shows is never sent', async ({ page }) => {
  const track = await mountLostFirstPackets(page, false)
  await page.waitForTimeout(4_000)
  expect(await track.evaluate((media) => media.muted)).toBe(true)
})
