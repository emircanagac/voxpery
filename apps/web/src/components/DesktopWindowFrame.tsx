import { Suspense, lazy } from 'react'
import { isTauri } from '../secureStorage'

const DesktopWindowChrome = lazy(() => import('./WindowControls').then((module) => ({ default: module.DesktopWindowChrome })))

/** The desktop app's window buttons and borders. Browsers have their own and never load these. */
export default function DesktopWindowFrame() {
  if (!isTauri()) return null
  return <Suspense fallback={null}><DesktopWindowChrome /></Suspense>
}
