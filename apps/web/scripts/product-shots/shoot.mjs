// Takes the product picture of the README, the landing page and link previews: the real app with a
// real voice room and test accounts. docs/DEVELOPMENT.md says what has to run first.
//   npm run product-shot              replaces both files of the picture
//   npm run product-shot -- <file>    saves it there instead
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { AVATAR_DRAWINGS } from '../../src/avatarDrawings.ts'
import { cameraScene, gameScene, SERVER_ICONS } from './art.mjs'

const WEB_DIR = fileURLToPath(new URL('../..', import.meta.url))
const PICTURE_FILES = ['src/assets/voxpery.png', 'public/social-preview.png'].map((file) => path.join(WEB_DIR, file))
const API = 'http://127.0.0.1:3101'
const WEB = 'http://127.0.0.1:5273'
const LIVEKIT = '127.0.0.1:7880'
const VIEW = { width: 1440, height: 810 }

const PEOPLE = {
  nova: { drawing: 'cat', camera: { wall: ['#5a3d7a', '#2c2350'], light: '#ffb072', shirt: '#3c5bb0', prop: 'lights' } },
  kai: { drawing: 'panda' },
  deniz: { drawing: 'bear', camera: { wall: ['#2f6d73', '#173844'], light: '#ffe2ae', shirt: '#c9553f', prop: 'shelf' } },
  luna: { drawing: 'rabbit', camera: { wall: ['#d58a76', '#8a4a5c'], light: '#ffe9c9', shirt: '#54479c', prop: 'window' } },
  max: { drawing: 'frog' },
  ece: { drawing: 'penguin' },
  sam: { drawing: 'koala' },
  mira: { drawing: 'owl' },
}
const VOICE = ['nova', 'kai', 'deniz', 'luna', 'max']
const SQUAD = [['kai', 'panda', 0.9], ['nova', 'cat', 0.75], ['deniz', 'bear', 0.3], ['luna', 'rabbit', 0.6]]

// Each account keeps its own client address, like real visitors, so the per-address limits stay on.
const addresses = new Map()
async function call(token, method, route, body, ip = addresses.get(token)) {
  const response = await fetch(`${API}${route}`, {
    method,
    headers: {
      'content-type': 'application/json',
      origin: WEB,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(ip ? { 'x-forwarded-for': ip } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${text}`)
  return text ? JSON.parse(text) : null
}

/** Runs in the page before the app: cameras, microphones and shared screens come from pictures. */
function fakeDevices({ camera, screen, speaks }) {
  const realNow = Date.now.bind(Date)
  window.__timeShift = 0
  Date.now = () => realNow() + window.__timeShift
  // As in the installed web app, which does not show the "Get the desktop app" button.
  const matchMedia = window.matchMedia.bind(window)
  window.matchMedia = (query) => matchMedia(query === '(display-mode: standalone)' ? 'all' : query)
  localStorage.setItem('voxpery-settings-noise-suppression', '0')
  const picture = async (source, width, height) => {
    const image = new Image()
    image.src = source
    await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), { width, height })
    const context = canvas.getContext('2d')
    const draw = () => context.drawImage(image, 0, 0, width, height)
    draw()
    setInterval(draw, 200)
    return canvas.captureStream(5).getVideoTracks()[0]
  }
  const microphone = () => {
    const audio = new AudioContext()
    const destination = audio.createMediaStreamDestination()
    const voice = audio.createOscillator()
    voice.type = 'sawtooth'
    voice.frequency.value = 170
    const level = audio.createGain()
    level.gain.value = speaks ? 0.35 : 0
    voice.connect(level).connect(destination)
    voice.start()
    return destination.stream.getAudioTracks()[0]
  }
  navigator.mediaDevices.getUserMedia = async (wanted) => {
    const tracks = []
    if (wanted.audio) tracks.push(microphone())
    if (wanted.video) tracks.push(await picture(camera, 1280, 720))
    return new MediaStream(tracks)
  }
  navigator.mediaDevices.getDisplayMedia = async () => {
    const track = await picture(screen, 1920, 1080)
    track.applyConstraints = async () => {}
    return new MediaStream([track])
  }
}

const dataUrl = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`

/** The accounts have fixed names, so the database must be new, and it is never one on another host. */
function throwawayUrl(name) {
  const value = process.env[name]
  if (!value || !['127.0.0.1', 'localhost'].includes(new URL(value).hostname)) {
    throw new Error(`Set ${name} to an empty throwaway database on this computer.`)
  }
  return value
}

const databaseUrl = throwawayUrl('PRODUCT_SHOT_DATABASE_URL')
const redisUrl = throwawayUrl('PRODUCT_SHOT_REDIS_URL')
if (!process.env.LIVEKIT_API_SECRET) throw new Error('Set LIVEKIT_API_SECRET (and LIVEKIT_API_KEY, unless it is devkey) as in the running LiveKit.')
await fetch(`http://${LIVEKIT}`).catch(() => { throw new Error(`LiveKit does not answer on ${LIVEKIT}.`) })

const workDir = await mkdtemp(path.join(tmpdir(), 'voxpery-product-shot-'))
const processes = []
/** Starts a part of the app and waits until it answers. */
async function start(command, args, cwd, env, url) {
  if (await fetch(url).then(() => true, () => false)) throw new Error(`Something else already runs on ${url}.`)
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] })
  processes.push(child)
  for (;;) {
    if (child.exitCode !== null) throw new Error(`${command} ${args.join(' ')} stopped with code ${child.exitCode}.`)
    if (await fetch(url).then((response) => response.ok, () => false)) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

const browser = await chromium.launch({
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
})
try {
  await start('cargo', ['run', '--locked'], path.join(WEB_DIR, '../server'), {
    APP_ENV: 'development',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    REDIS_PASSWORD: '',
    SERVER_HOST: '127.0.0.1',
    SERVER_PORT: '3101',
    CORS_ORIGINS: WEB,
    COOKIE_SECURE: 'false',
    JWT_SECRET: randomBytes(32).toString('hex'),
    PUBLIC_API_URL: API,
    ATTACHMENTS_LOCAL_DIR: path.join(workDir, 'attachments'),
    LIVEKIT_WS_URL: `ws://${LIVEKIT}`,
    LIVEKIT_API_URL: `http://${LIVEKIT}`,
    LIVEKIT_API_KEY: process.env.LIVEKIT_API_KEY || 'devkey',
    AUTH_RATE_LIMIT_MAX: '1000', // the browsers below sign in from one address
    // Lets each account sign up from its own address.
    TRUSTED_PROXY_CIDRS: '127.0.0.1/32',
    // Keeps what a developer's .env sets out of the picture.
    REGISTRATION_MODE: 'open',
    EMAIL_VERIFICATION_REQUIRED: 'false',
    TURNSTILE_SECRET_KEY: '',
    SMTP_HOST: '',
    LINK_PREVIEWS_ENABLED: 'false',
  }, `${API}/health`)
  await start(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5273', '--strictPort'], WEB_DIR, {
    VITE_API_URL: API,
    VITE_TURNSTILE_SITE_KEY: '',
  }, WEB)

  // Pictures the server stores must be PNG.
  const painter = await browser.newPage()
  const png = (svg) => painter.evaluate(async (source) => {
    const image = new Image()
    image.src = source
    await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 })
    canvas.getContext('2d').drawImage(image, 0, 0, 256, 256)
    return canvas.toDataURL('image/png')
  }, dataUrl(svg))

  const legal = await call(null, 'GET', '/api/auth/legal-documents')
  const people = {}
  for (const [index, [name, { drawing }]] of Object.entries(PEOPLE).entries()) {
    const address = `198.18.7.${index + 1}`
    const password = randomBytes(12).toString('hex')
    const { token, user } = await call(null, 'POST', '/api/auth/register', {
      username: name,
      email: `${name}-${randomUUID().slice(0, 8)}@example.com`,
      password,
      terms_accepted: true,
      terms_version: legal.current_terms_version,
      privacy_notice_acknowledged: true,
      privacy_notice_version: legal.current_privacy_notice_version,
      kvkk_notice_acknowledged: true,
      kvkk_notice_version: legal.current_kvkk_notice_version,
    }, address)
    addresses.set(token, address)
    await call(token, 'PATCH', '/api/auth/profile', { avatar_url: await png(AVATAR_DRAWINGS[drawing]) })
    people[name] = { token, id: user.id, password }
  }

  const owner = people.nova.token
  const makeServer = async (name, icon) =>
    call(owner, 'POST', '/api/servers', { name, icon_url: await png(SERVER_ICONS[icon]) })
  await makeServer('Campfire Crew', 'campfire')
  for (const [name, icon] of [['Movie Night', 'film'], ['Side Projects', 'code'], ['Band Practice', 'music']]) await makeServer(name, icon)
  const home = (await call(owner, 'GET', '/api/servers')).find((entry) => entry.name === 'Campfire Crew')
  for (const name of Object.keys(PEOPLE)) if (name !== 'nova') await call(people[name].token, 'POST', '/api/servers/join', { invite_code: home.invite_code })

  for (const channel of await call(owner, 'GET', `/api/servers/${home.id}/channels`)) {
    if (channel.name !== 'general') await call(owner, 'DELETE', `/api/channels/${channel.id}`)
  }
  for (const [name, channel_type, category] of [
    ['game-plans', 'text', 'GENERAL'], ['clips', 'text', 'GENERAL'], ['movie-night', 'text', 'GENERAL'],
    ['Lounge', 'voice', 'VOICE'], ['Gaming', 'voice', 'VOICE'], ['Quiet corner', 'voice', 'VOICE'],
  ]) await call(owner, 'POST', '/api/channels', { server_id: home.id, name, channel_type, category })
  for (const [name, color, members] of [['Organizer', '#5fd0a5', ['ece', 'deniz']], ['Streamer', '#6ea8ff', ['kai']]]) {
    const role = await call(owner, 'POST', `/api/servers/${home.id}/roles`, { name, color, permissions: 0 })
    for (const member of members) await call(owner, 'PUT', `/api/servers/${home.id}/members/${people[member].id}/roles`, { role_ids: [role.id] })
  }

  const pages = {}
  await Promise.all([...VOICE, 'ece', 'mira'].map(async (name) => {
    const main = name === 'nova'
    const context = await browser.newContext({
      viewport: main ? VIEW : { width: 1100, height: 700 },
      deviceScaleFactor: main ? 4 / 3 : 1, // the picture is 1920x1080
      colorScheme: 'dark', locale: 'en-US',
    })
    await context.addInitScript(fakeDevices, {
      camera: PEOPLE[name].camera ? dataUrl(cameraScene(PEOPLE[name].drawing, PEOPLE[name].camera)) : null,
      screen: name === 'kai' ? dataUrl(gameScene(SQUAD)) : null,
      speaks: name === 'deniz',
    })
    const page = await context.newPage()
    await page.goto(`${WEB}/login`)
    await page.getByLabel('Email or Username').fill(name)
    await page.getByLabel('Password', { exact: true }).fill(people[name].password)
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
    await page.waitForURL(/\/(servers|social)/)
    await page.locator('.server-icon[aria-label="Campfire Crew"]').click()
    pages[name] = page
  }))

  for (const name of VOICE) {
    const page = pages[name]
    await page.getByRole('button', { name: /^Voice channel Lounge/ }).click()
    await page.getByRole('button', { name: 'Leave voice channel' }).waitFor({ timeout: 30_000 })
    await page.waitForTimeout(1500)
  }
  await pages.kai.getByRole('button', { name: 'Share screen' }).click()
  await pages.kai.getByRole('button', { name: 'Start sharing' }).click()
  for (const name of ['deniz', 'luna', 'nova']) {
    await pages[name].getByRole('button', { name: 'Turn on camera' }).click()
    const confirm = pages[name].locator('.modal').getByRole('button', { name: /start|turn on/i })
    await confirm.click({ timeout: 4000 }).catch(() => {})
  }
  await pages.max.locator('.active-call-bar').getByRole('button', { name: /^mute/i }).click()
  for (const name of ['nova', 'deniz', 'luna']) await pages[name].getByRole('button', { name: 'Watch stream' }).click()

  const nova = pages.nova
  await nova.evaluate(() => { window.__timeShift = 42 * 60_000 + 7_000 })
  await nova.waitForTimeout(12_000) // the stream reaches full quality
  await nova.locator('.screen-share-preview').filter({ hasText: 'kai' }).hover()
  await nova.getByRole('button', { name: 'Focus stream' }).click()
  await nova.mouse.move(VIEW.width / 2, 2)
  await nova.waitForTimeout(3500) // the buttons on the stream fade out
  const picture = path.join(workDir, 'picture.png')
  await nova.screenshot({ path: picture })
  for (const file of process.argv[2] ? [path.resolve(process.argv[2])] : PICTURE_FILES) {
    await copyFile(picture, file)
    console.log(`Saved ${file}`)
  }
} catch (error) {
  // What the pages showed helps to adjust a step to a changed screen.
  const folder = await mkdtemp(path.join(tmpdir(), 'voxpery-product-shot-failed-'))
  const pages = browser.contexts().flatMap((context) => context.pages())
  await Promise.all(pages.map((page, index) => page.screenshot({ path: path.join(folder, `${index}.png`) }).catch(() => {})))
  console.error(`Screenshots of the failed run: ${folder}`)
  throw error
} finally {
  await browser.close()
  for (const child of processes) child.kill()
  await rm(workDir, { recursive: true, force: true })
}
