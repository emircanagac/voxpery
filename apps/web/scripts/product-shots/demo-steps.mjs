// The steps of the looping demo: chat, joining a voice channel, watching a shared screen.
// Saves pictures of the app and `scenes.json` (which picture when, and where the pointer clicks).
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { cameraScene, gameScene } from './art.mjs'
import { dataUrl, PEOPLE, SQUAD } from './stage.mjs'

const FPS = 30
const SHARE_SECONDS = 3.7
const MESSAGE = 'On my way!'

export async function record({ pages, people, home, call, view, out }) {
  await mkdir(out, { recursive: true })
  const { nova, kai, deniz, luna, max } = pages
  const scenes = { view, fps: FPS, chat: [], voice: [], share: [], points: {} }
  let count = 0
  const shoot = async (list, extra = {}) => {
    const file = `${String(count++).padStart(4, '0')}.jpg`
    await nova.screenshot({ path: path.join(out, file), type: 'jpeg', quality: 95 })
    list.push({ file, ...extra })
  }
  const point = async (name, locator) => {
    const box = await locator.boundingBox()
    scenes.points[name] = [box.x + box.width / 2, box.y + box.height / 2]
  }
  const rest = () => nova.mouse.move(view.width / 2, 2)

  const join = async (page) => {
    await page.getByRole('button', { name: /^Voice channel Lounge/ }).click()
    await page.getByRole('button', { name: 'Leave voice channel' }).waitFor({ timeout: 30_000 })
  }
  for (const page of [deniz, kai, luna, max]) { await join(page); await page.waitForTimeout(800) }
  await max.locator('.active-call-bar').getByRole('button', { name: /^mute/i }).click()

  // Chat
  const channel = (await call(people.nova.token, 'GET', `/api/servers/${home.id}/channels`)).find(({ name }) => name === 'game-plans')
  const send = (name, content) => call(people[name].token, 'POST', `/api/messages/${channel.id}`, { content })
  await nova.getByRole('button', { name: /game-plans/ }).first().click()
  await nova.waitForTimeout(800)
  await nova.getByRole('button', { name: /member/i }).first().click() // hides the member list: more room for the rest
  await rest()
  await send('ece', 'Can’t make it tonight, have fun!')
  const plan = await send('deniz', 'Camp at the ridge tonight? 🔥')
  for (const name of ['luna', 'ece', 'max']) await call(people[name].token, 'POST', `/api/messages/item/${plan.id}/reactions`, { emoji: '🔥' })
  await send('luna', 'I’m in! Bringing snacks 🍪')
  await nova.waitForTimeout(1500)
  await shoot(scenes.chat, { step: 'start' })
  await send('kai', 'We’re in the Lounge, I’ll share my screen 🎮')
  await nova.waitForTimeout(900)
  await shoot(scenes.chat, { step: 'incoming' })
  const box = nova.locator('.chat-input textarea, .message-input textarea, textarea[placeholder*="game-plans"]').first()
  await point('composer', box)
  await box.click()
  await rest()
  for (const letter of MESSAGE) {
    await nova.keyboard.type(letter)
    await nova.waitForTimeout(120)
    await shoot(scenes.chat, { step: 'type' })
  }
  await nova.keyboard.press('Enter')
  await nova.waitForTimeout(900)
  await shoot(scenes.chat, { step: 'sent' })

  // Voice
  const lounge = nova.getByRole('button', { name: /^Voice channel Lounge/ })
  await point('lounge', lounge)
  await join(nova)
  await rest()
  await nova.waitForTimeout(3000)
  const speaks = async (page) => {
    await Promise.all([kai, deniz, luna].map((other) => other.evaluate((on) => window.__speak(on), other === page)))
    await nova.waitForTimeout(1300)
  }
  await shoot(scenes.voice)
  for (const page of [deniz, luna, kai]) { await speaks(page); await shoot(scenes.voice) }

  // Screen share
  await kai.getByRole('button', { name: 'Share screen' }).click()
  await kai.getByRole('button', { name: 'Choose what to share' }).click()
  for (const name of ['deniz', 'luna', 'nova']) {
    await pages[name].getByRole('button', { name: 'Turn on camera' }).click()
    await pages[name].locator('.modal').getByRole('button', { name: /start|turn on/i }).click({ timeout: 3000 }).catch(() => {})
  }
  for (const name of ['deniz', 'luna', 'nova']) await pages[name].getByRole('button', { name: 'Turn off camera' }).waitFor()
  await nova.waitForFunction(() => [...document.querySelectorAll('video')].filter((video) => video.videoWidth > 0 && video.offsetWidth > 40).length >= 3)
  const watch = nova.getByRole('button', { name: 'Watch stream' })
  await watch.waitFor()
  await rest()
  await nova.waitForTimeout(2500)
  await point('watch', watch)
  await shoot(scenes.voice, { step: 'live' })
  for (const page of [deniz, luna, nova]) await page.getByRole('button', { name: 'Watch stream' }).click()
  // The film zooms in on the stream and the people; this button would be cut in half at its edge.
  await nova.addStyleTag({ content: '.screen-share-strip-toggle { visibility: hidden }' })
  await rest()
  await nova.waitForTimeout(9500) // the stream reaches full quality, and its buttons fade out

  // The moving pictures are drawn over the videos frame by frame, so the film does not depend on
  // how fast this computer encodes video.
  await nova.evaluate(() => {
    const now = Date.now()
    window.__film = { now, time: 0, images: new Map() }
    Date.now = () => now + Math.round(window.__film.time * 1000)
  })
  const total = Math.round(SHARE_SECONDS * FPS)
  const speakers = ['deniz', 'luna', 'kai']
  let speaker = null
  for (let index = 0; index < total; index += 1) {
    const time = index / FPS
    const current = speakers[Math.floor(index / total * speakers.length)]
    if (current !== speaker) { speaker = current; await speaks(pages[current]) }
    const lift = (name) => name === speaker ? Math.abs(Math.sin(time * 9)) * 14 : Math.sin(time * 2 + name.length) * 3
    const pictures = {
      kai: dataUrl(gameScene(SQUAD, time + 0.001)),
      ...Object.fromEntries(['nova', 'deniz', 'luna'].map((name) => [name, dataUrl(cameraScene(PEOPLE[name].drawing, PEOPLE[name].camera, lift(name)))])),
    }
    const found = await nova.evaluate(async ({ pictures, time }) => {
      window.__film.time = time
      for (const animation of document.getAnimations()) {
        if (animation instanceof CSSAnimation) { animation.pause(); animation.currentTime = 5000 + time * 1000 }
      }
      const names = []
      await Promise.all([...document.querySelectorAll('video')].filter((video) => video.offsetWidth > 40).map(async (video) => {
        let holder = video.parentElement
        let name = null
        while (holder && !(name = Object.keys(pictures).find((key) => holder.textContent.includes(key)))) holder = holder.parentElement
        if (!name) return
        names.push(name)
        const image = new Image()
        image.src = pictures[name]
        await image.decode()
        let canvas = video.nextElementSibling
        if (!canvas?.dataset?.film) {
          canvas = document.createElement('canvas')
          canvas.dataset.film = '1'
          canvas.width = video.offsetWidth * 2
          canvas.height = video.offsetHeight * 2
          canvas.style.cssText = `position:absolute;left:${video.offsetLeft}px;top:${video.offsetTop}px;width:${video.offsetWidth}px;height:${video.offsetHeight}px;border-radius:${getComputedStyle(video).borderRadius};pointer-events:none`
          video.after(canvas)
        }
        const scale = Math.max(canvas.width / image.width, canvas.height / image.height)
        canvas.getContext('2d').drawImage(image, (canvas.width - image.width * scale) / 2, (canvas.height - image.height * scale) / 2, image.width * scale, image.height * scale)
      }))
      return names
    }, { pictures, time })
    if (found.length !== 4) throw new Error(`Expected the stream and three cameras, found: ${found.join(', ')}`)
    await shoot(scenes.share)
  }
  await writeFile(path.join(out, 'scenes.json'), JSON.stringify(scenes, null, 1))
  console.log(`Saved ${count} pictures in ${out}`)
}
