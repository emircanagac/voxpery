/**
 * RNNoise WASM integration for ML-based noise suppression.
 *
 * Uses an AudioWorkletNode to feed mic audio through RNNoise's
 * denoiser in 480-sample frames (10 ms at 48 kHz). A ring buffer
 * inside the worklet processor bridges the 128-sample render quanta
 * with the 480-frame size so no audio is lost or sped up.
 *
 * Adds about 10 ms latency, which is imperceptible for voice chat.
 */

import { isStoredNoiseSuppressionEnabled } from '../voiceDevices'
import { shouldUseLightweightMobileVoicePipeline } from './mobileVoicePipeline'
import simdWasmUrl from './rnnoise-simd/rnnoise-simd.wasm?url'
import scalarWorkletUrl from './rnnoise-worklet-scalar.ts?worker&url'
import type { RnnoiseCommand } from './rnnoise-worklet-processor'
import simdWorkletUrl from './rnnoise-worklet-simd.ts?worker&url'
import { updateVoiceDiagnostics, type RnnoiseRuntimeStatus } from './voiceDiagnostics'

/** The smallest function that uses SIMD; browsers without it refuse the module. */
const SIMD_PROBE = Uint8Array.of(
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
)

/** The SIMD build denoises about 3.5 times faster; the other one carries its WebAssembly inside the worklet. */
const usesSimd = typeof WebAssembly !== 'undefined' && WebAssembly.validate(SIMD_PROBE)
const processorUrl = usesSimd ? simdWorkletUrl : scalarWorkletUrl

/** Tracks contexts that already have the processor, so it is not registered needlessly. */
const registeredContexts = new WeakSet<BaseAudioContext>()

async function ensureWorkletRegistered(ctx: BaseAudioContext): Promise<void> {
  if (registeredContexts.has(ctx)) return
  updateVoiceDiagnostics({ rnnoiseWorkletUrl: processorUrl })
  await ctx.audioWorklet.addModule(processorUrl)
  registeredContexts.add(ctx)
}

async function fetchFile(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`RNNoise could not be loaded (${response.status})`)
  return response.arrayBuffer()
}

const loadWasm = (): Promise<ArrayBuffer | undefined> => usesSimd ? fetchFile(simdWasmUrl) : Promise.resolve(undefined)

let preloadStarted = false

/**
 * Brings RNNoise's files into the browser's cache when a voice join is likely or has started, so
 * that the microphone does not wait for them. Does nothing for those who will not use them: phones,
 * and people who turned noise suppression off.
 */
export function preloadRnnoise(): void {
  if (preloadStarted || shouldUseLightweightMobileVoicePipeline() || !isStoredNoiseSuppressionEnabled()) return
  preloadStarted = true
  Promise.all([fetchFile(processorUrl), loadWasm()]).catch(() => { preloadStarted = false })
}

export interface RnnoiseNode {
  /** AudioWorkletNode to insert into the Web Audio graph. */
  node: AudioWorkletNode
  /** Current runtime state for production parity diagnostics. */
  getStatus: () => RnnoiseRuntimeStatus
  /** Wait for the denoiser to become ready, or return the terminal/timeout status. */
  waitUntilReady: (timeoutMs?: number) => Promise<RnnoiseRuntimeStatus>
  /** Toggle noise suppression on/off without rebuilding the graph. */
  setEnabled: (v: boolean) => void
  /** Release WASM memory and disconnect the node. */
  destroy: () => void
}

/**
 * Create an AudioWorkletNode that runs RNNoise on every mic frame.
 *
 * When `enabled` is false the node acts as a transparent passthrough.
 * While WASM is still loading it briefly outputs silence so raw background
 * noise does not leak before RNNoise is ready. The WebAssembly is loaded the
 * first time noise suppression is on, and never while it stays off.
 */
export async function createRnnoiseNode(
  ctx: BaseAudioContext,
  enabled: boolean,
): Promise<RnnoiseNode> {
  const failure = (error: unknown) => error instanceof Error ? error : new Error('RNNoise could not be loaded')
  const [firstWasm] = await Promise.all([enabled ? loadWasm().catch(failure) : undefined, ensureWorkletRegistered(ctx)])

  const node = new AudioWorkletNode(ctx, 'rnnoise-processor', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: { enabled },
  })

  let destroyed = false
  let loadStarted = false
  let status: RnnoiseRuntimeStatus = enabled ? 'loading' : 'disabled'
  let hasReadyProcessor = false
  let fallbackAfterTimeout = false
  let wanted = enabled
  let readyListeners: Array<(status: RnnoiseRuntimeStatus) => void> = []

  const setStatus = (next: RnnoiseRuntimeStatus, rnnoiseError?: string) => {
    status = next
    updateVoiceDiagnostics({
      rnnoiseStatus: next,
      rnnoiseError,
      rnnoiseWorkletUrl: processorUrl,
    })
    if (next === 'ready' || next === 'failed' || next === 'disabled') {
      const listeners = readyListeners
      readyListeners = []
      listeners.forEach((listener) => listener(next))
    }
  }

  type ProcessorMessage = {
    type: 'ready' | 'load-failed' | 'process-failed'
    message?: string
  }

  setStatus(status)

  node.port.onmessage = (event: MessageEvent<ProcessorMessage>) => {
    if (destroyed) return
    const data = event.data
    if (data.type === 'ready') {
      hasReadyProcessor = true
      if (fallbackAfterTimeout && wanted) send({ type: 'set-enabled', enabled: true })
      fallbackAfterTimeout = false
      setStatus(wanted ? 'ready' : 'disabled')
    } else if (data.type === 'load-failed' || data.type === 'process-failed') {
      if (data.type === 'load-failed') loadStarted = false // tried again when switched on again
      setStatus('failed', data.message ?? 'RNNoise processor failed')
    }
  }

  const send = (command: RnnoiseCommand, transfer: Transferable[] = []) => node.port.postMessage(command, transfer)
  const load = (wasm: ArrayBuffer | undefined | Error) => {
    if (destroyed) return
    if (wasm instanceof Error) {
      loadStarted = false
      send({ type: 'load-failed' })
      setStatus('failed', wasm.message)
    } else {
      send({ type: 'load', wasm }, wasm ? [wasm] : [])
    }
  }
  if (enabled) {
    loadStarted = true
    load(firstWasm)
  }

  node.onprocessorerror = () => {
    if (!destroyed) setStatus('failed', 'RNNoise AudioWorklet processor crashed')
  }

  return {
    node,
    getStatus() {
      return status
    },
    waitUntilReady(timeoutMs = 3500) {
      if (status === 'ready' || status === 'failed' || status === 'disabled') {
        return Promise.resolve(status)
      }
      return new Promise((resolve) => {
        let settled = false
        const finish = (next: RnnoiseRuntimeStatus) => {
          if (settled) return
          settled = true
          window.clearTimeout(timeout)
          resolve(next)
        }
        const timeout = window.setTimeout(() => {
          fallbackAfterTimeout = true
          setStatus('failed', `RNNoise did not become ready within ${timeoutMs}ms`)
          send({ type: 'set-enabled', enabled: false })
          finish('failed')
        }, timeoutMs)
        readyListeners.push(finish)
      })
    },
    setEnabled(v: boolean) {
      if (!destroyed) {
        wanted = v
        setStatus(v ? (hasReadyProcessor ? 'ready' : 'loading') : 'disabled')
        // While it loads the processor is silent. Once that took too long, the microphone stays
        // audible without noise suppression until RNNoise is ready.
        send({ type: 'set-enabled', enabled: v && !fallbackAfterTimeout })
        if (v && !loadStarted) {
          loadStarted = true
          void loadWasm().catch(failure).then(load)
        }
      }
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      setStatus('disabled')
      send({ type: 'destroy' })
      node.disconnect()
    },
  }
}
