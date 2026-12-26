// Films the looping demo of the README and the landing page.
// docs/DEVELOPMENT.md says what has to run first.
//   npm run product-demo -- <output folder>
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { render } from './demo-render.mjs'
import { record } from './demo-steps.mjs'
import { onStage } from './stage.mjs'

const VIEW = { width: 1280, height: 720 }
const out = path.resolve(process.argv[2] ?? '.')
// Kept when named, so that `demo-render.mjs <frames> <output folder>` can put the film together again.
const kept = process.env.PRODUCT_DEMO_FRAMES
const frames = kept ? path.resolve(kept) : await mkdtemp(path.join(tmpdir(), 'voxpery-product-demo-'))
try {
  await onStage({ view: VIEW, scale: 2 }, (stage) => record({ ...stage, view: VIEW, out: frames }))
  await render(frames, out)
} finally {
  if (!kept) await rm(frames, { recursive: true, force: true })
}
