import { describe, expect, it } from 'vitest'
import swSource from '../public/sw.js?raw'
import { SERVICE_WORKER_BUILD_PLACEHOLDER, serviceWorkerBuildId, stampServiceWorker } from './serviceWorkerBuild'

// Stands in for SHA-256 (vite.config.ts): any hex digest of the text.
function sha256(text: string): string {
  let hash = 2166136261
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
  return hash.toString(16).padStart(8, '0').repeat(8)
}

describe('service worker build stamp', () => {
  it('gives each set of build files its own id, whatever their order', () => {
    const first = serviceWorkerBuildId(['assets/index-aaa.js', 'assets/index-bbb.css'], sha256)
    expect(first).toMatch(/^[0-9a-f]{12}$/)
    expect(serviceWorkerBuildId(['assets/index-bbb.css', 'assets/index-aaa.js'], sha256)).toBe(first)
    expect(serviceWorkerBuildId(['assets/index-ccc.js', 'assets/index-bbb.css'], sha256)).not.toBe(first)
  })

  it('names the cache of public/sw.js after the build', () => {
    expect(swSource).toContain(`'voxpery-static-${SERVICE_WORKER_BUILD_PLACEHOLDER}'`)
    const stamped = stampServiceWorker(swSource, '0123456789ab')
    expect(stamped).toContain("const CACHE_NAME = 'voxpery-static-0123456789ab'")
    expect(stamped).not.toContain(SERVICE_WORKER_BUILD_PLACEHOLDER)
  })

  it('refuses a bad id or a worker without the placeholder', () => {
    expect(() => stampServiceWorker(swSource, "x'; evil()")).toThrow()
    expect(() => stampServiceWorker('const CACHE_NAME = "fixed"', '0123456789ab')).toThrow()
  })
})
