export interface RuntimeConfig {
  apiUrl?: string
  turnstileSiteKey?: string
  giphyApiKey?: string
}

declare global {
  interface Window {
    /** Written by /runtime-config.js, which loads before the app. */
    __VOXPERY_RUNTIME_CONFIG__?: RuntimeConfig
  }
}

/** Addresses of this deployment; they take the place of the values chosen at build time. */
export function runtimeConfig(): RuntimeConfig {
  return (typeof window === 'undefined' ? undefined : window.__VOXPERY_RUNTIME_CONFIG__) ?? {}
}

/**
 * A public key for this deployment. The build value belongs to whoever built the image, so once the
 * deployment sets its own API address, a key it leaves empty means the feature is off.
 */
export function deploymentKey(name: 'turnstileSiteKey' | 'giphyApiKey', buildValue: string | undefined): string {
  const config = runtimeConfig()
  return (config[name] || (config.apiUrl ? '' : buildValue) || '').trim()
}
