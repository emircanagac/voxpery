import { useSyncExternalStore } from 'react'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

const motionAllowed = () => document.visibilityState === 'visible'
  && document.hasFocus()
  && !window.matchMedia(REDUCED_MOTION).matches

function subscribe(onChange: () => void) {
  const reducedMotion = window.matchMedia(REDUCED_MOTION)
  document.addEventListener('visibilitychange', onChange)
  window.addEventListener('focus', onChange)
  window.addEventListener('blur', onChange)
  reducedMotion.addEventListener('change', onChange)
  return () => {
    document.removeEventListener('visibilitychange', onChange)
    window.removeEventListener('focus', onChange)
    window.removeEventListener('blur', onChange)
    reducedMotion.removeEventListener('change', onChange)
  }
}

const ignore = () => () => undefined

/**
 * Whether moving pictures may play: the window is in front and the system does not ask for less
 * motion. Listens only while something wants to play.
 */
export function useMotionAllowed(wanted: boolean): boolean {
  return useSyncExternalStore(wanted ? subscribe : ignore, motionAllowed, () => false)
}
