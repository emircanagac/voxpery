import { create } from 'zustand'

/** Cards with the title and picture of linked pages; on unless turned off on this device. */
export const LINK_PREVIEWS_STORAGE_KEY = 'voxpery-settings-link-previews'

function readShowLinkPreviews(): boolean {
  try {
    return localStorage.getItem(LINK_PREVIEWS_STORAGE_KEY) !== '0'
  } catch {
    return true
  }
}

interface LinkPreviewPreference {
  showLinkPreviews: boolean
  setShowLinkPreviews: (show: boolean) => void
}

export const useLinkPreviewPreference = create<LinkPreviewPreference>((set) => ({
  showLinkPreviews: readShowLinkPreviews(),
  setShowLinkPreviews: (show) => {
    try {
      if (show) localStorage.removeItem(LINK_PREVIEWS_STORAGE_KEY)
      else localStorage.setItem(LINK_PREVIEWS_STORAGE_KEY, '0')
    } catch { /* Storage may be unavailable; the choice then holds for this visit only. */ }
    set({ showLinkPreviews: show })
  },
}))

/** Whether message rows draw their cards now, for code outside React. */
export const linkPreviewsShown = () => useLinkPreviewPreference.getState().showLinkPreviews

/**
 * Part of a sent message: with previews turned off on this device, the server does not read the
 * pages it links to, so nobody gets a card.
 */
export const linkPreviewsForSending = () => (linkPreviewsShown() ? undefined : false)
