import { expect, test } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

// After a deploy, a tab of the previous build asks for code the server no longer has (404).
test('a page whose code is gone after a deploy reloads once instead of showing the error screen', { tag: '@core' }, async ({ page }) => {
  const server = buildCoreServer()
  const state = createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: buildCoreChannels(server.id) },
    membersByServerId: { [server.id]: buildCoreMembers() },
  })
  await installMockCoreApi(page, state)
  let pageCodeRequests = 0
  await page.route(/\/src\/pages\/NotFoundPage\.tsx/, async (route) => {
    pageCodeRequests += 1
    if (pageCodeRequests === 1) await route.fulfill({ status: 404, body: '' })
    else await route.continue()
  })
  await page.goto('/servers')
  await expect(page.locator('.chat-header .channel-title')).toHaveText('general')
  await page.evaluate(() => { (window as Window & { beforeDeploy?: boolean }).beforeDeploy = true })

  await page.evaluate(() => {
    history.pushState(null, '', '/no-such-page')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })

  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await expect(page.getByText('Something went wrong')).toHaveCount(0)
  expect(pageCodeRequests).toBe(2)
  // The page was reloaded to get the new build.
  expect(await page.evaluate(() => (window as Window & { beforeDeploy?: boolean }).beforeDeploy)).toBeUndefined()
})
