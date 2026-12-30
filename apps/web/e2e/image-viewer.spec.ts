import { crc32, deflateSync } from 'node:zlib'
import { expect, test, type Page } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const api = 'http://localhost:3001/api/attachments/content'
const longName = `${'a-very-long-name-that-does-not-fit-'.repeat(5)}.pdf`

/** A PNG in one color. A real one: Firefox renames a download whose name does not fit its content. */
function picture(width: number, height: number, color: [number, number, number]) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4)
    const sum = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 0, 0, 0])
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  const rows = Buffer.alloc(height * (1 + Math.ceil(width / 8)))
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('PLTE', Buffer.from(color)),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const pictures: Record<string, Buffer> = {
  sunset: picture(1280, 720, [255, 165, 0]),
  tower: picture(600, 1800, [0, 128, 128]),
  map: picture(900, 900, [128, 0, 128]),
}

async function openChannel(page: Page, shown = Object.keys(pictures)) {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  const image = (id: string) => ({ id, url: `${api}/${id}?exp=4102444800&sig=a`, type: 'image/png', name: `${id}.png`, size: 23552 })
  const file = (name: string, type: string, size?: number) => ({ url: `${api}/${encodeURIComponent(name)}?exp=4102444800&sig=a`, type, name, size })
  await installMockCoreApi(page, createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [
        buildServerMessage(general.id, 'Look at **this** view', { id: 'first', attachments: [...shown.slice(0, 2).map(image), file('raid-plan.pdf', 'application/pdf', 192)] }),
        buildServerMessage(general.id, 'Files', { id: 'files', attachments: [file(longName, 'application/pdf', 5_000_000), file('old-notes', 'application/zip')] }),
        ...(shown.length > 2 ? [buildServerMessage(general.id, '', { id: 'last', attachments: [image(shown[2])] })] : []),
      ],
    },
  }))
  await page.route(`${api}/**`, (route) => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!)
    return route.fulfill(pictures[id]
      ? { contentType: 'image/png', headers: { 'access-control-allow-origin': route.request().headers().origin ?? '*', 'access-control-allow-credentials': 'true' }, body: pictures[id] }
      : { contentType: 'application/octet-stream', body: 'file' })
  })
  await page.goto('/servers')
  await expect(page.getByRole('button', { name: 'Preview sunset.png' })).toBeVisible()
}

for (const width of [1366, 360]) {
  test(`files of a message are cards that fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await openChannel(page)
    const card = page.getByRole('group', { name: 'raid-plan.pdf' })
    await expect(card).toContainText('PDF · 192 B')
    // The card stands under the pictures of its message.
    const image = (await page.getByRole('button', { name: 'Preview sunset.png' }).boundingBox())!
    expect((await card.boundingBox())!.y).toBeGreaterThanOrEqual(image.y + image.height)
    // An old file without a size shows none.
    await expect(page.getByRole('group', { name: 'old-notes' })).toHaveText('old-notesDownload')
    const long = page.getByRole('group', { name: longName })
    const box = (await long.boundingBox())!
    const list = (await page.locator('.chat-messages').boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(list.x + list.width)
    const button = (await long.getByRole('button', { name: `Download ${longName}` }).boundingBox())!
    expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width)
  })
}

test('the picture viewer names the sender, goes through the pictures of the chat, copies and downloads', { tag: '@core' }, async ({ page, context, browserName }) => {
  // Only Chromium lets a test read the clipboard; the copy itself runs in every browser.
  const readsClipboard = browserName === 'chromium'
  if (readsClipboard) await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openChannel(page)
  await page.getByRole('button', { name: 'Preview tower.png' }).click()
  let viewer = page.getByRole('dialog', { name: 'tower.png' })
  await expect(viewer).toContainText('2 of 3')
  await expect(viewer).toContainText('in #general')
  await expect(viewer).toContainText('600 × 1800')
  await expect(viewer).toContainText('23.0 KB')
  await expect(viewer.getByText('Look at this view')).toBeVisible()
  const image = (await viewer.getByRole('img', { name: 'tower.png' }).boundingBox())!
  expect(image.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  expect(image.width / image.height).toBeCloseTo(600 / 1800, 2)

  await viewer.getByRole('button', { name: 'Copy image' }).click()
  await expect(viewer.getByRole('status')).toHaveText('Image copied')
  if (readsClipboard) expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toEqual(['image/png'])
  const download = page.waitForEvent('download')
  await viewer.getByRole('button', { name: 'Download image' }).click()
  expect((await download).suggestedFilename()).toBe('tower.png')

  await page.keyboard.press('ArrowRight')
  viewer = page.getByRole('dialog', { name: 'map.png' })
  await expect(viewer).toContainText('3 of 3')
  await expect(viewer.locator('.chat-image-preview-status')).toBeEmpty()
  await page.keyboard.press('ArrowRight')
  await expect(viewer).toBeVisible()
  await viewer.getByRole('button', { name: 'Previous image' }).click()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('dialog', { name: 'sunset.png' })).toContainText('1 of 3')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('an enlarged picture leaves no empty edge when the window gets smaller', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 })
  await openChannel(page)
  await page.getByRole('button', { name: 'Preview sunset.png' }).click()
  const picture = page.getByRole('dialog').getByRole('img', { name: 'sunset.png' })
  await expect(picture).toBeVisible()
  for (let step = 0; step < 3; step += 1) await page.keyboard.press('+')
  // As far to one side as it goes.
  await page.mouse.move(700, 400)
  await page.mouse.down()
  await page.mouse.move(10, 400, { steps: 5 })
  await page.mouse.move(-2000, 400)
  await page.mouse.up()
  const edges = () => picture.evaluate((image) => {
    const stage = image.closest('.chat-image-preview-stage')!.getBoundingClientRect()
    const box = image.getBoundingClientRect()
    return { left: Math.round(stage.left - box.left), right: Math.round(box.right - stage.right) }
  })
  expect((await edges()).right).toBe(0)
  await page.setViewportSize({ width: 700, height: 800 })
  await expect.poll(async () => Math.min(...Object.values(await edges()))).toBeGreaterThanOrEqual(0)
})

test('the viewer of the only picture has no arrows, and the back button closes it', async ({ page }) => {
  await openChannel(page, ['sunset'])
  await page.getByRole('button', { name: 'Preview sunset.png' }).click()
  const viewer = page.getByRole('dialog', { name: 'sunset.png' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Next image' })).toHaveCount(0)
  await expect(viewer).not.toContainText('1 of 1')
  await page.goBack()
  await expect(viewer).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Preview sunset.png' })).toBeVisible()
})

test('a browser that cannot copy pictures shows no copy button', async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'ClipboardItem') })
  await openChannel(page)
  await page.getByRole('button', { name: 'Preview sunset.png' }).click()
  const viewer = page.getByRole('dialog', { name: 'sunset.png' })
  await expect(viewer.getByRole('button', { name: 'Download image' })).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Copy image' })).toHaveCount(0)
})

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 } })

  test('a swipe shows the next picture', async ({ page }) => {
    await openChannel(page)
    await page.getByRole('button', { name: 'Preview sunset.png' }).tap()
    await expect(page.getByRole('dialog', { name: 'sunset.png' })).toBeVisible()
    const swipe = (from: number, to: number) => page.locator('.chat-image-preview-stage').evaluate((stage, [start, end]) => {
      const touch = (x: number) => new Touch({ identifier: 1, target: stage, clientX: x, clientY: 300 })
      stage.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(start)], changedTouches: [touch(start)] }))
      stage.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch(end)] }))
    }, [from, to])
    await swipe(300, 100)
    await expect(page.getByRole('dialog', { name: 'tower.png' })).toBeVisible()
    await swipe(100, 300)
    await expect(page.getByRole('dialog', { name: 'sunset.png' })).toBeVisible()
    await swipe(200, 180)
    await expect(page.getByRole('dialog', { name: 'sunset.png' })).toBeVisible()
  })
})
