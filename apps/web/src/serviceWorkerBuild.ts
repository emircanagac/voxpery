// public/sw.js names its cache after the build it belongs to. The build writes its id in place of
// the placeholder; a changed sw.js also makes browsers install the new worker.
export const SERVICE_WORKER_BUILD_PLACEHOLDER = '__VOXPERY_BUILD__'

/** A short id for a build, from the names of its files (which carry content hashes). */
export function serviceWorkerBuildId(fileNames: string[], hash: (text: string) => string): string {
  return hash([...fileNames].sort().join('\n')).slice(0, 12)
}

export function stampServiceWorker(source: string, buildId: string): string {
  if (!/^[0-9a-f]{12}$/.test(buildId)) throw new Error(`Invalid service worker build id: ${buildId}`)
  if (!source.includes(SERVICE_WORKER_BUILD_PLACEHOLDER)) throw new Error('public/sw.js has no build placeholder')
  return source.replaceAll(SERVICE_WORKER_BUILD_PLACEHOLDER, buildId)
}
