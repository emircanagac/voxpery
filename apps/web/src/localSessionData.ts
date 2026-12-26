export const LAST_CHANNELS_STORAGE_KEY = 'voxpery-last-channel-ids'
export const ACTIVE_SERVER_STORAGE_KEY = 'voxpery-active-server-id'
const DRAFT_MENTION_STORAGE_KEY = 'voxpery-draft-mention'
/** Kept in `localStorage` by components/chatAttachmentCache.ts. */
export const ATTACHMENT_IMAGE_SIZE_STORAGE_KEY = 'voxpery-attachment-image-sizes'

const memoryCleanups = new Set<() => void>()

/**
 * Adds a cache in memory to what is forgotten on sign-out. The module that holds the cache calls
 * this, so the first screen does not load that module only to empty it.
 */
export function forgetOnSignOut(clear: () => void) {
  memoryCleanups.add(clear)
}

/** Forgets what the signed-out account left in this tab, so the next one cannot see it. */
export function clearLocalSessionData() {
  memoryCleanups.forEach((clear) => clear())
  try {
    localStorage.removeItem(ATTACHMENT_IMAGE_SIZE_STORAGE_KEY)
    sessionStorage.removeItem(LAST_CHANNELS_STORAGE_KEY)
    sessionStorage.removeItem(ACTIVE_SERVER_STORAGE_KEY)
    sessionStorage.removeItem(DRAFT_MENTION_STORAGE_KEY)
  } catch { /* Storage may be unavailable; there is then nothing to clear. */ }
}
