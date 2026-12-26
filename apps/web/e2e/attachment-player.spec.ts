import { readFileSync } from 'node:fs'
import { expect, test, type Page, type Route } from '@playwright/test'
import { buildCoreChannels, buildCoreMembers, buildCoreServer, buildServerMessage, createMockCoreState, installMockCoreApi } from './mock-core-api'

const video = readFileSync(new URL('./fixtures/clip.webm', import.meta.url))
const api = 'http://localhost:3001/api/attachments'

/** Twenty seconds of silence. */
function sound() {
  const samples = Buffer.alloc(8000 * 20, 128)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + samples.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(8000, 28)
  header.writeUInt16LE(1, 32)
  header.writeUInt16LE(8, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples.length, 40)
  return Buffer.concat([header, samples])
}

const files = {
  clip: { type: 'video/webm', name: 'clutch-round.webm', bytes: video },
  song: { type: 'audio/wav', name: 'song.wav', bytes: sound() },
  broken: { type: 'video/webm', name: 'broken.webm', bytes: Buffer.from('no video') },
  old: { type: 'video/x-msvideo', name: 'old.avi', bytes: Buffer.from('avi') },
}

function sendPart(route: Route, type: string, bytes: Buffer) {
  const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '') ?? []
  if (first === undefined) return route.fulfill({ contentType: type, headers: { 'accept-ranges': 'bytes' }, body: bytes })
  const start = Number(first)
  const end = last ? Math.min(Number(last), bytes.length - 1) : bytes.length - 1
  return route.fulfill({
    status: 206,
    contentType: type,
    headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${bytes.length}` },
    body: bytes.subarray(start, end + 1),
  })
}

async function openChannel(page: Page) {
  const server = buildCoreServer()
  const channels = buildCoreChannels(server.id)
  const general = channels.find((channel) => channel.name === 'general')!
  const at = (minute: number) => new Date(Date.parse('2026-12-01T10:00:00.000Z') + minute * 600_000).toISOString()
  await installMockCoreApi(page, createMockCoreState({
    servers: [server],
    channelsByServerId: { [server.id]: channels },
    membersByServerId: { [server.id]: buildCoreMembers() },
    messagesByChannelId: {
      [general.id]: [
        ...Array.from({ length: 60 }, (_, index) => buildServerMessage(general.id, `Filler ${index}`, { id: `filler-${index}`, created_at: at(index) })),
        ...Object.entries(files).map(([id, file], index) => buildServerMessage(general.id, `File ${id}`, {
          id,
          created_at: at(60 + index),
          attachments: [{ id, url: `${api}/content/${id}?exp=1&sig=old`, type: file.type, name: file.name, size: file.bytes.length }],
        })),
      ],
    },
  }))
  const requests: string[] = []
  await page.route(`${api}/**`, (route) => {
    const url = new URL(route.request().url())
    const [, , , step, id] = url.pathname.split('/')
    const file = files[id as keyof typeof files]
    requests.push(`${step} ${id}`)
    if (step === 'link') return route.fulfill({ json: { url: `${api}/content/${id}?exp=2&sig=new`, media_url: `${api}/media/${id}?grant=g` } })
    if (step === 'content' && url.searchParams.get('sig') !== 'new') return route.fulfill({ status: 403, json: { error: 'Attachment access denied' } })
    return sendPart(route, file.type, file.bytes)
  })
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/servers')
  await expect(page.locator('[data-message-id="old"]')).toBeVisible()
  return requests
}

const playing = (element: HTMLMediaElement) => !element.paused && element.currentTime > 0

test('a video plays in its place, loads nothing before that and only one file plays at a time', { tag: '@core' }, async ({ page }) => {
  // Without a sound device, as on a CI runner, Firefox reports an error for sound that is not muted.
  await page.addInitScript(() => document.addEventListener('loadstart', ({ target }) => {
    if (target instanceof HTMLAudioElement) target.muted = true
  }, true))
  const requests = await openChannel(page)
  const clip = page.getByRole('group', { name: 'clutch-round.webm' })
  await expect(clip).toContainText('KB')
  await expect(clip.locator('video')).toHaveCount(0)
  // A format this browser cannot play can still be downloaded.
  await expect(page.locator('[data-message-id="old"]').getByRole('button', { name: 'Download old.avi' })).toBeVisible()
  expect(requests).toEqual([])

  await clip.scrollIntoViewIfNeeded()
  const closed = await clip.boundingBox()
  await clip.getByRole('button', { name: 'Play clutch-round.webm' }).click()
  const video = clip.locator('video')
  await expect.poll(() => video.evaluate(playing)).toBe(true)
  expect(await clip.boundingBox()).toEqual(closed)
  await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 15 })
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => !element.seeking && element.currentTime >= 15)).toBe(true)

  // Reading older messages does not stop it, although its row is far outside the view.
  await clip.hover()
  await page.mouse.wheel(0, -2500)
  await expect(page.locator('[data-message-id="filler-59"]')).toHaveCount(0)
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused && element.isConnected)).toBe(true)

  await page.getByRole('button', { name: 'Jump to latest messages' }).click()
  const song = page.getByRole('group', { name: 'song.wav' })
  await song.scrollIntoViewIfNeeded()
  const before = await song.boundingBox()
  await song.getByRole('button', { name: 'Play song.wav' }).click()
  await expect.poll(() => song.locator('audio').evaluate(playing)).toBe(true)
  expect((await song.boundingBox())!.height).toBe(before!.height)
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true)
})

test('a file that does not play says so and can be downloaded, also long after the message was loaded', async ({ page }) => {
  const requests = await openChannel(page)
  const broken = page.getByRole('group', { name: 'broken.webm' })
  await broken.getByRole('button', { name: 'Play broken.webm' }).click()
  await expect(broken.getByRole('status')).toHaveText('This file cannot be played here. You can download it.')
  const download = page.waitForEvent('download')
  await broken.getByRole('button', { name: 'Download broken.webm' }).click()
  expect((await download).suggestedFilename()).toBe('broken.webm')
  // The signed address in the message had run out; the app asked for a new one.
  expect(requests.slice(-3)).toEqual(['content broken', 'link broken', 'content broken'])
})
