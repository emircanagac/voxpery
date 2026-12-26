import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, createMockCoreState, installMockCoreApi } from './mock-core-api'

/** Holds the files over an element, then drops them there. */
async function hold(page: Page, selector: string, type: 'dragover' | 'drop', names: string[]) {
  return page.locator(selector).evaluate((element, { type, names }) => {
    const dataTransfer = new DataTransfer()
    for (const name of names) dataTransfer.items.add(new File(['content'], name, { type: 'text/plain' }))
    const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer })
    element.dispatchEvent(event)
    return event.defaultPrevented
  }, { type, names })
}

test.describe('dropping files on a conversation', () => {
  test('adds them to the message box without sending', { tag: '@core' }, async ({ page }) => {
    const server = buildCoreServer()
    const state = createMockCoreState({
      servers: [server], channelsByServerId: { [server.id]: buildCoreChannels(server.id) }, membersByServerId: { [server.id]: buildCoreMembers() },
    })
    await installMockCoreApi(page, state)
    await page.route('**/api/attachments/upload', async (route) => {
      const id = `file-${Math.random()}`
      await route.fulfill({ json: [{ id, url: `/uploads/${id}`, type: 'text/plain', name: 'note.txt', size: 7 }] })
    })
    await page.goto('/servers')
    const composer = page.locator('textarea[data-message-composer]:visible')
    await expect(composer).toBeVisible()

    await hold(page, '.chat-messages:visible', 'dragover', ['plan.txt'])
    const cover = page.locator('.chat-file-drop')
    await expect(cover).toContainText('Drop to add to #general')
    await expect(cover).toBeInViewport({ ratio: 1 })

    await hold(page, '.chat-messages:visible', 'drop', ['plan.txt', 'map.txt'])
    await expect(cover).toHaveCount(0)
    await expect(page.locator('.dm-draft-attachment')).toHaveCount(2)
    await expect(composer).toBeFocused()

    // Elsewhere nothing takes the file, and the browser does not open it either.
    expect(await hold(page, '.member-sidebar', 'drop', ['plan.txt'])).toBe(true)
    await expect(page.locator('.dm-draft-attachment')).toHaveCount(2)
  })
})
