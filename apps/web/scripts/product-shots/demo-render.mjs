// Puts the pictures of demo-steps.mjs together: captions, pointer, zoom and end card.
// node scripts/product-shots/demo-render.mjs <frames folder> <output folder>
// Writes voxpery-demo.mp4 (site), voxpery-demo.gif (README) and voxpery-demo.jpg (poster). Needs ffmpeg.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const LOGO = fileURLToPath(new URL('../../public/voxpery-logo.svg', import.meta.url))
const SIZE = { width: 1600, height: 900 }

/** Runs in the page: draws the film at one moment. */
function film({ scenes, SIZE }) {
  const canvas = document.querySelector('canvas')
  const context = canvas.getContext('2d')
  const { view, points, fps } = scenes
  const [CHAT, VOICE, SHARE, END, LENGTH] = [0, 3.2, 5.3, 8.6, 10.6]
  // Each caption lies over the app where its screen shows no text: under the messages, above the
  // people, on the sky of the shared game.
  const CAPTIONS = [
    { from: CHAT, to: VOICE, at: [1038, 716], text: 'Chat with your friends' },
    { from: VOICE, to: SHARE, at: [1010, 188], text: 'Jump into voice with one click' },
    { from: SHARE + 0.3, to: END, at: [793, 190], text: 'Share your screen in 1080p60, for free' },
  ]
  const images = {}
  const ease = (from, to, time) => {
    const part = Math.min(1, Math.max(0, (time - from) / (to - from)))
    return part * part * (3 - 2 * part)
  }
  const mix = (a, b, part) => a + (b - a) * part
  const [start, incoming, ...rest] = scenes.chat
  const typed = rest.filter(({ step }) => step === 'type')
  const sent = rest.at(-1)
  const [quiet, ...talk] = scenes.voice.filter(({ step }) => step !== 'live')
  const live = scenes.voice.at(-1)
  const CHAT_ZOOM = 0.22
  const SHARE_ZOOM = 0.325
  const TYPE_FROM = 1.15
  const TYPE_STEP = 0.09
  const SENT = TYPE_FROM + typed.length * TYPE_STEP + 0.15

  function pictureAt(time) {
    if (time < 0.5) return start
    if (time < TYPE_FROM) return incoming
    if (time < SENT) return typed[Math.min(typed.length - 1, Math.floor((time - TYPE_FROM) / TYPE_STEP))]
    if (time < VOICE) return sent
    if (time < SHARE) {
      const passed = time - VOICE
      if (passed < 0.3) return quiet
      return passed < 1.2 ? talk[Math.min(talk.length - 1, Math.floor((passed - 0.3) / 0.45))] : live
    }
    return scenes.share[Math.min(scenes.share.length - 1, Math.round((time - SHARE) * fps))]
  }

  function pointerAt(time) {
    const away = [view.width * 0.62, view.height * 0.8]
    const moves = [[SENT + 0.1, VOICE - 0.12, away, points.lounge], [VOICE + 1.1, SHARE - 0.12, points.lounge, points.watch]]
    for (const [from, to, a, b] of moves) {
      if (time < from || time > to + 0.4) continue
      const part = ease(from, to, time)
      return { at: [mix(a[0], b[0], part), mix(a[1], b[1], part)], click: time > to ? (time - to) / 0.4 : null, alpha: Math.min(1, (time - from) / 0.12, (to + 0.4 - time) / 0.12) }
    }
    return null
  }

  function pointer({ at: [x, y], click, alpha }) {
    context.save()
    context.globalAlpha = Math.max(0, alpha)
    context.translate(x, y)
    if (click !== null) {
      context.beginPath()
      context.arc(0, 0, 8 + click * 22, 0, 7)
      context.strokeStyle = `rgba(255,255,255,${0.9 * (1 - click)})`
      context.lineWidth = 3
      context.stroke()
    }
    context.scale(1.35, 1.35)
    context.beginPath()
    for (const [px, py] of [[0, 0], [0, 17], [4, 13.2], [6.8, 19.6], [9.8, 18.3], [7, 12], [12.4, 12]]) context.lineTo(px, py)
    context.closePath()
    context.fillStyle = '#fff'
    context.strokeStyle = '#10152a'
    context.lineWidth = 1.6
    context.lineJoin = 'round'
    context.fill()
    context.stroke()
    context.restore()
  }

  function app(time) {
    // The chat and the shared screen are shown closer, so that they can be read at README size.
    const chat = 1 - ease(VOICE + 0.05, VOICE + 0.45, time)
    const share = ease(SHARE + 0.25, SHARE + 0.8, time)
    const zoom = 1 + CHAT_ZOOM * chat + SHARE_ZOOM * share
    const left = share * (view.width - view.width / (1 + SHARE_ZOOM))
    const top = 53 * (chat + share)
    const scale = SIZE.width / view.width * zoom
    context.save()
    context.translate(-left * scale, -top * scale)
    context.scale(scale, scale)
    context.drawImage(images[pictureAt(time).file], 0, 0, view.width, view.height)
    const at = pointerAt(time)
    if (at) pointer(at)
    context.restore()
  }

  function caption({ from, to, at: [x, y], text }, time) {
    // The first one is there from the start, because the film begins again on it.
    const alpha = Math.min(from === CHAT ? 1 : ease(from, from + 0.2, time), 1 - ease(to - 0.15, to, time))
    if (alpha <= 0) return
    context.save()
    context.globalAlpha = alpha
    context.font = '700 46px Inter'
    const width = context.measureText(text).width + 64
    context.beginPath()
    context.roundRect(x - width / 2, y - 42, width, 84, 42)
    context.fillStyle = 'rgba(12,16,34,.88)'
    context.fill()
    context.strokeStyle = 'rgba(255,154,74,.75)'
    context.lineWidth = 2.5
    context.stroke()
    context.fillStyle = '#fff'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(text, x, y + 2)
    context.restore()
  }

  function endCard(alpha) {
    if (alpha <= 0) return
    const middle = SIZE.height / 2
    context.save()
    context.globalAlpha = alpha
    context.fillStyle = 'rgba(16,21,42,.9)'
    context.fillRect(0, 0, SIZE.width, SIZE.height)
    context.drawImage(images.logo, SIZE.width / 2 - 130, middle - 330, 260, 260)
    context.textAlign = 'center'
    context.fillStyle = '#fff'
    context.font = '800 112px Inter'
    context.fillText('Voxpery', SIZE.width / 2, middle + 35)
    context.fillStyle = '#c3cdea'
    context.font = '500 42px Inter'
    context.fillText('Windows, macOS, Linux and browser', SIZE.width / 2, middle + 115)
    context.fillText('Open source, on a server you own', SIZE.width / 2, middle + 175)
    context.fillStyle = '#ff9a4a'
    context.font = '700 50px Inter'
    context.fillText('voxpery.com', SIZE.width / 2, middle + 275)
    context.restore()
  }

  function draw(time) {
    app(time)
    for (const entry of CAPTIONS) if (time >= entry.from && time <= entry.to) caption(entry, time)
    endCard(ease(END, END + 0.3, time))
  }

  window.prepare = async () => {
    const files = [...scenes.chat, ...scenes.voice, ...scenes.share].map(({ file }) => file)
    await Promise.all([...files.map((file) => [file, `/${file}`]), ['logo', '/logo.svg']].map(async ([key, source]) => {
      const image = new Image()
      image.src = source
      await image.decode()
      images[key] = image
    }))
    await Promise.all(['500', '700', '800'].map((weight) => document.fonts.load(`${weight} 50px Inter`)))
    return LENGTH
  }
  window.frame = (time) => {
    draw(time)
    // The last moments fade into the first picture, so the repeat has no jump.
    const back = ease(LENGTH - 0.3, LENGTH, time)
    if (back > 0) {
      const last = context.getImageData(0, 0, SIZE.width, SIZE.height)
      draw(0)
      const first = document.createElement('canvas')
      Object.assign(first, SIZE)
      first.getContext('2d').drawImage(canvas, 0, 0)
      context.putImageData(last, 0, 0)
      context.globalAlpha = back
      context.drawImage(first, 0, 0)
      context.globalAlpha = 1
    }
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]
  }
}

function ffmpeg(args, stdin = 'ignore') {
  const child = spawn('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: [stdin, 'inherit', 'inherit'] })
  return { child, done: once(child, 'close').then(([code]) => { if (code) throw new Error(`ffmpeg stopped with code ${code}`) }) }
}

export async function render(frames, out) {
  const scenes = JSON.parse(await readFile(path.join(frames, 'scenes.json'), 'utf8'))
  await mkdir(out, { recursive: true })
  const browser = await chromium.launch({ executablePath: process.env.PRODUCT_SHOT_BROWSER || undefined })
  const page = await browser.newPage()
  await page.route('http://demo.local/**', async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1)
    if (!name) return route.fulfill({ contentType: 'text/html', body: `<canvas width="${SIZE.width}" height="${SIZE.height}"></canvas>` })
    if (name === 'logo.svg') return route.fulfill({ contentType: 'image/svg+xml', body: await readFile(LOGO) })
    return route.fulfill({ path: path.join(frames, path.basename(name)) })
  })
  await page.goto('http://demo.local/')
  await page.evaluate(film, { scenes, SIZE })
  const length = await page.evaluate(() => window.prepare())

  const stills = process.env.STILLS?.split(',').map(Number)
  const video = path.join(out, 'voxpery-demo.mp4')
  if (stills) {
    for (const time of stills) await writeFile(path.join(out, `still-${time}.jpg`), Buffer.from(await page.evaluate((at) => window.frame(at), time), 'base64'))
    await browser.close()
  } else {
    const { child, done } = ffmpeg(['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(scenes.fps), '-i', '-',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-movflags', '+faststart', video], 'pipe')
    for (let index = 0; index < Math.round(length * scenes.fps); index += 1) {
      const picture = Buffer.from(await page.evaluate((at) => window.frame(at), index / scenes.fps), 'base64')
      if (!child.stdin.write(picture)) await once(child.stdin, 'drain')
    }
    child.stdin.end()
    await done
    await browser.close()
    await ffmpeg(['-i', video, '-vf', 'fps=12.5,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=2:diff_mode=rectangle',
      '-loop', '0', path.join(out, 'voxpery-demo.gif')]).done
    await ffmpeg(['-i', video, '-frames:v', '1', '-q:v', '3', path.join(out, 'voxpery-demo.jpg')]).done
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await render(path.resolve(process.argv[2]), path.resolve(process.argv[3] ?? '.'))
