import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSocketStore } from './stores/socket'
import {
  LEAVE_VOICE_FOR_EXIT_EVENT,
  leaveVoiceBeforeExit,
  listenForDesktopQuit,
  type LeaveVoiceForExitDetail,
} from './voiceExit'

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  handlers: new Map<string, () => void>(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.listen }))

function onLeave(handler: (detail: LeaveVoiceForExitDetail) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent<LeaveVoiceForExitDetail>).detail)
  window.addEventListener(LEAVE_VOICE_FOR_EXIT_EVENT, listener)
  return () => window.removeEventListener(LEAVE_VOICE_FOR_EXIT_EVENT, listener)
}

describe('leaving voice before the app exits', () => {
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    vi.clearAllMocks()
    tauri.handlers.clear()
    tauri.listen.mockImplementation(async (name: string, handler: () => void) => {
      tauri.handlers.set(name, handler)
      return () => tauri.handlers.delete(name)
    })
    tauri.invoke.mockResolvedValue(undefined)
  })

  afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup())
    vi.useRealTimers()
    useSocketStore.setState({ socket: null })
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  })

  it('returns at once when the page is not in voice', async () => {
    const started = Date.now()
    await leaveVoiceBeforeExit()
    expect(Date.now() - started).toBeLessThan(50)
  })

  it('waits for the voice disconnect to finish', async () => {
    const steps: string[] = []
    cleanups.push(onLeave(({ waitUntil }) => {
      steps.push('leave')
      waitUntil(new Promise<void>((resolve) => setTimeout(() => {
        steps.push('disconnected')
        resolve()
      }, 30)))
    }))
    await leaveVoiceBeforeExit()
    steps.push('exit')
    expect(steps).toEqual(['leave', 'disconnected', 'exit'])
  })

  it('does not wait longer than the timeout for a disconnect that hangs', async () => {
    vi.useFakeTimers()
    cleanups.push(onLeave(({ waitUntil }) => waitUntil(new Promise(() => {}))))
    let done = false
    const leaving = leaveVoiceBeforeExit(500).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(499)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await leaving
    expect(done).toBe(true)
  })

  it('waits for the leave message to leave the socket', async () => {
    vi.useFakeTimers()
    const socket = { readyState: WebSocket.OPEN, bufferedAmount: 120 } as unknown as WebSocket
    useSocketStore.setState({ socket })
    cleanups.push(onLeave(({ waitUntil }) => waitUntil(Promise.resolve())))
    let done = false
    const leaving = leaveVoiceBeforeExit().then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(100)
    expect(done).toBe(false)
    Object.assign(socket, { bufferedAmount: 0 })
    await vi.advanceTimersByTimeAsync(20)
    await leaving
    expect(done).toBe(true)
  })

  it('answers the desktop quit request after leaving voice', async () => {
    ;(window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {}
    const steps: string[] = []
    cleanups.push(onLeave(({ waitUntil }) => {
      steps.push('leave')
      waitUntil(Promise.resolve())
    }))
    tauri.invoke.mockImplementation(async (command: string) => {
      steps.push(command)
    })
    const stop = listenForDesktopQuit(async () => {
      steps.push('last step')
    })
    cleanups.push(stop)
    await vi.waitFor(() => expect(tauri.handlers.has('voxpery://quit-requested')).toBe(true))

    tauri.handlers.get('voxpery://quit-requested')?.()
    await vi.waitFor(() => expect(steps).toEqual(['leave', 'last step', 'desktop_ready_to_quit']))
  })

  it('listens for the desktop quit request only in the desktop app', () => {
    listenForDesktopQuit()()
    expect(tauri.listen).not.toHaveBeenCalled()
  })
})
