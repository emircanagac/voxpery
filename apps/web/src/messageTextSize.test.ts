import { afterEach, describe, expect, it } from 'vitest'
import { getMessageTextSize, initializeMessageTextSize, MESSAGE_TEXT_SIZE_STORAGE_KEY, setMessageTextSize } from './messageTextSize'

describe('message text size', () => {
    afterEach(() => {
        localStorage.clear()
        delete document.documentElement.dataset.messageTextSize
    })

    it('starts at the default size', () => {
        initializeMessageTextSize()
        expect(getMessageTextSize()).toBe('default')
        expect(document.documentElement.dataset.messageTextSize).toBe('default')
    })

    it('applies a choice at once and keeps it on this device', () => {
        setMessageTextSize('large')
        expect(document.documentElement.dataset.messageTextSize).toBe('large')
        expect(localStorage.getItem(MESSAGE_TEXT_SIZE_STORAGE_KEY)).toBe('large')
        delete document.documentElement.dataset.messageTextSize
        initializeMessageTextSize()
        expect(document.documentElement.dataset.messageTextSize).toBe('large')

        setMessageTextSize('default')
        expect(localStorage.getItem(MESSAGE_TEXT_SIZE_STORAGE_KEY)).toBeNull()
    })

    it('ignores a stored value it does not know', () => {
        localStorage.setItem(MESSAGE_TEXT_SIZE_STORAGE_KEY, 'huge')
        expect(getMessageTextSize()).toBe('default')
    })
})
