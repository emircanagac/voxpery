import { useEffect, useRef } from 'react'

const COMPOSER_SELECTOR = 'textarea[data-message-composer]'

/**
 * Puts the caret back in the message box once a dialog or inline editor over the chat has
 * closed, so typing can go on without a click. Runs after the dialog restored its own focus,
 * and leaves focus alone when the user already moved it somewhere outside the chat.
 */
export function focusMessageComposerSoon() {
    window.setTimeout(() => {
        const composer = document.querySelector<HTMLTextAreaElement>(COMPOSER_SELECTOR)
        if (!composer || composer.disabled || composer.closest('[inert]')) return
        const active = document.activeElement
        const chatArea = composer.closest('.chat-area')
        if (active && !active.contains(composer) && !chatArea?.contains(active)) return
        composer.focus({ preventScroll: true })
    }, 0)
}

/** Calls {@link focusMessageComposerSoon} each time `open` turns false. */
export function useComposerFocusAfterClose(open: boolean) {
    const wasOpenRef = useRef(open)
    useEffect(() => {
        if (wasOpenRef.current && !open) focusMessageComposerSoon()
        wasOpenRef.current = open
    }, [open])
}
