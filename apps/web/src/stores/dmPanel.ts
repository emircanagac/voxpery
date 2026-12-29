import { create } from 'zustand'

const STORAGE_KEY = 'voxpery-dm-panel-open'

function savedOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

/** Whether the person or group of the open conversation stands beside it; this device remembers. */
export const useDmPanelStore = create<{ open: boolean; toggle: () => void }>()((set, get) => ({
  open: savedOpen(),
  toggle: () => {
    const open = !get().open
    set({ open })
    try {
      localStorage.setItem(STORAGE_KEY, String(open))
    } catch {
      // The choice then holds until the page is closed.
    }
  },
}))
