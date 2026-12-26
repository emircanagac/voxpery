import { create } from 'zustand'
import { createSecureId } from '../secureId'

export type ToastLevel = 'info' | 'error'

export interface ToastItem {
  id: string
  /** A later notification with the same key takes the place of this one; it is then also the id. */
  key?: string
  title: string
  message: string
  level: ToastLevel
  /** A button in the notification (for example Reload). */
  action?: { label: string; onSelect: () => void }
  /** Who the notification is about; the photo is shown and the texts, which name people and places, are not translated. */
  person?: { username: string; avatarUrl: string | null }
}

interface ToastState {
  toasts: ToastItem[]
  /** `ttlMs` Infinity keeps the notification until it is dismissed. */
  pushToast: (toast: Omit<ToastItem, 'id'>, ttlMs?: number) => void
  dismissToast: (id: string) => void
}

const toastTimers = new Map<string, number>()

function toastMatches(first: Omit<ToastItem, 'id'>, second: ToastItem): boolean {
  return first.level === second.level
    && first.title === second.title
    && first.message === second.message
}

function scheduleDismiss(id: string, ttlMs: number, dismiss: (toastId: string) => void): void {
  if (!Number.isFinite(ttlMs)) return
  const current = toastTimers.get(id)
  if (current != null) window.clearTimeout(current)
  const timer = window.setTimeout(() => dismiss(id), ttlMs)
  toastTimers.set(id, timer)
}

export const useToastStore = create<ToastState>()((set, get) => ({
  toasts: [],
  pushToast: (toast, ttlMs = 5000) => {
    if (toast.key) {
      const next = { ...toast, id: toast.key }
      set((s) => ({
        toasts: s.toasts.some((current) => current.id === next.id)
          ? s.toasts.map((current) => (current.id === next.id ? next : current))
          : [...s.toasts, next],
      }))
      scheduleDismiss(next.id, ttlMs, get().dismissToast)
      return
    }
    const duplicate = get().toasts.find((current) => toastMatches(toast, current))
    if (duplicate) {
      scheduleDismiss(duplicate.id, ttlMs, get().dismissToast)
      return
    }
    const id = createSecureId()
    set((s) => ({ toasts: [...s.toasts, { ...toast, id }] }))
    scheduleDismiss(id, ttlMs, get().dismissToast)
  },
  dismissToast: (id) => {
    const timer = toastTimers.get(id)
    if (timer != null) window.clearTimeout(timer)
    toastTimers.delete(id)
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
}))

