import { t } from './i18n'
/** Size of message text in conversations; channel and member lists keep their own size. */
export type MessageTextSize = 'small' | 'default' | 'large'

export const MESSAGE_TEXT_SIZE_STORAGE_KEY = 'voxpery-settings-message-text-size'

export const MESSAGE_TEXT_SIZE_OPTIONS: ReadonlyArray<{ id: MessageTextSize; label: string; px: number }> = [
    { id: 'small', label: t('Small'), px: 14 },
    { id: 'default', label: t('Default'), px: 16 },
    { id: 'large', label: t('Large'), px: 18 },
]

/** Line height of message text at each size; mirrors --message-line-height in tokens.css. */
export const MESSAGE_LINE_HEIGHT_PX: Record<MessageTextSize, number> = { small: 20, default: 22, large: 25 }

export function isMessageTextSize(value: unknown): value is MessageTextSize {
    return value === 'small' || value === 'default' || value === 'large'
}

/** The choice stored on this device, or "default". */
export function getMessageTextSize(): MessageTextSize {
    try {
        const stored = localStorage.getItem(MESSAGE_TEXT_SIZE_STORAGE_KEY)
        return isMessageTextSize(stored) ? stored : 'default'
    } catch {
        return 'default'
    }
}

/** The size the page shows now (the root attribute), falling back to the stored choice. */
export function currentMessageTextSize(): MessageTextSize {
    const applied = typeof document === 'undefined' ? undefined : document.documentElement.dataset.messageTextSize
    return isMessageTextSize(applied) ? applied : getMessageTextSize()
}

/** Sets `data-message-text-size` on the root; the CSS variables of each size follow from it. */
export function applyMessageTextSize(size: MessageTextSize, root: HTMLElement = document.documentElement) {
    root.dataset.messageTextSize = size
}

export function setMessageTextSize(size: MessageTextSize) {
    try {
        if (size === 'default') localStorage.removeItem(MESSAGE_TEXT_SIZE_STORAGE_KEY)
        else localStorage.setItem(MESSAGE_TEXT_SIZE_STORAGE_KEY, size)
    } catch { /* Storage may be unavailable; the size then holds for this visit only. */ }
    applyMessageTextSize(size)
}

export function initializeMessageTextSize() {
    applyMessageTextSize(getMessageTextSize())
}
