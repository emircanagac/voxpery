// Takes the product picture of the README, the landing page and link previews.
// docs/DEVELOPMENT.md says what has to run first.
//   npm run product-shot              replaces both files of the picture
//   npm run product-shot -- <file>    saves it there instead
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import { onStage, VOICE, WEB_DIR } from './stage.mjs'

const PICTURE_FILES = ['src/assets/voxpery.png', 'public/social-preview.png'].map((file) => path.join(WEB_DIR, file))
const VIEW = { width: 1440, height: 810 }

// The picture is 1920x1080.
await onStage({ view: VIEW, scale: 4 / 3 }, async ({ pages, workDir }) => {
  for (const name of VOICE) {
    const page = pages[name]
    await page.getByRole('button', { name: /^Voice channel Lounge/ }).click()
    await page.getByRole('button', { name: 'Leave voice channel' }).waitFor({ timeout: 30_000 })
    await page.waitForTimeout(1500)
  }
  await pages.deniz.evaluate(() => window.__speak(true))
  await pages.kai.getByRole('button', { name: 'Share screen' }).click()
  await pages.kai.getByRole('button', { name: 'Choose what to share' }).click()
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
  await nova.mouse.move(VIEW.width / 2, 2)
  await nova.waitForTimeout(3500) // the buttons on the stream fade out
  const picture = path.join(workDir, 'picture.png')
  await nova.screenshot({ path: picture })
  for (const file of process.argv[2] ? [path.resolve(process.argv[2])] : PICTURE_FILES) {
    await copyFile(picture, file)
    console.log(`Saved ${file}`)
  }
})
