import { useLayoutEffect } from 'react'
import { isTauri } from '../secureStorage'
import { useBackLayers } from './useBackLayers'

/**
 * On phones an open conversation has the screen to itself (`phone-conversation` in responsive.css):
 * the servers, the top bar and the account dock belong to the list, one step back from it.
 * `depth` is 0 for the list, 1 for a conversation and 2 for the chat over a voice channel.
 */
export function usePhoneConversation(depth: number, onBack: () => void) {
  const open = depth > 0
  useBackLayers(depth, onBack)
  useLayoutEffect(() => {
    if (!open) return
    // The top bar of the desktop app holds the buttons of its window.
    const names = isTauri() ? ['phone-conversation'] : ['phone-conversation', 'phone-conversation--no-topbar']
    document.documentElement.classList.add(...names)
    return () => document.documentElement.classList.remove(...names)
  }, [open])
}
