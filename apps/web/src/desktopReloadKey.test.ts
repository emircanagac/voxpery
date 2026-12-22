import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ isTauri: true }))
vi.mock('./secureStorage', () => ({ isTauri: () => mocks.isTauri }))

import { installDesktopReloadKeyGuard } from './desktopReloadKey'

/** Whether the webview still gets the key for its own reload. */
function browserHandles(init: KeyboardEventInit): boolean {
  return document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
}

describe('installDesktopReloadKeyGuard', () => {
  let remove = () => {}
  beforeEach(() => { mocks.isTauri = true })
  afterEach(() => remove())

  it('keeps F5 and Ctrl+F5 from reloading the desktop app, and leaves other keys alone', () => {
    remove = installDesktopReloadKeyGuard(window, false)
    expect(browserHandles({ key: 'F5', code: 'F5' })).toBe(false)
    expect(browserHandles({ key: 'F5', code: 'F5', ctrlKey: true })).toBe(false)
    expect(browserHandles({ key: 'r', code: 'KeyR', ctrlKey: true })).toBe(true)
    expect(browserHandles({ key: 'r', code: 'KeyR', metaKey: true })).toBe(true)
    expect(browserHandles({ key: 'F6', code: 'F6' })).toBe(true)
  })

  it('still lets a shortcut assigned to F5 see the key', () => {
    remove = installDesktopReloadKeyGuard(window, false)
    const shortcut = vi.fn()
    window.addEventListener('keydown', shortcut)
    browserHandles({ key: 'F5', code: 'F5' })
    window.removeEventListener('keydown', shortcut)
    expect(shortcut).toHaveBeenCalledOnce()
  })

  it('does nothing in a browser or a development build', () => {
    mocks.isTauri = false
    remove = installDesktopReloadKeyGuard(window, false)
    expect(browserHandles({ key: 'F5', code: 'F5' })).toBe(true)
    mocks.isTauri = true
    remove = installDesktopReloadKeyGuard(window, true)
    expect(browserHandles({ key: 'F5', code: 'F5' })).toBe(true)
  })
})
