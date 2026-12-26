/**
 * AudioWorkletProcessor that runs RNNoise ML-based noise suppression.
 *
 * This file executes inside the AudioWorklet scope and feeds mic audio through
 * the denoiser in 480-sample frames (10 ms at 48 kHz). Which build of RNNoise
 * that is comes from the entry file: rnnoise-worklet-simd.ts, or
 * rnnoise-worklet-scalar.ts for browsers without WebAssembly SIMD.
 *
 * A ring-buffer bridges the 128-sample render quanta with the 480-sample
 * frames so no audio is lost or sped up. Adds ~10 ms latency —
 * imperceptible for voice chat.
 */

/* ── AudioWorklet ambient types (not in standard DOM lib) ───────── */

declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: AudioWorkletNodeOptions)
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean
}

declare function registerProcessor(
  name: string,
  processorCtor: typeof AudioWorkletProcessor,
): void

/* ── imports ─────────────────────────────────────────────────────── */

import { DryMix } from './rnnoiseDryMix'

export interface Denoiser {
  /** Denoises 480 samples in place and returns how likely they hold a voice (0 to 1). */
  processFrame(frame: Float32Array): number
  destroy?(): void
}

export type RnnoiseCommand =
  | { type: 'set-enabled'; enabled: boolean }
  /** Sent once; `wasm` is what the SIMD build is made from. */
  | { type: 'load'; wasm?: ArrayBuffer }
  /** There is nothing to load, so audio passes through. */
  | { type: 'load-failed' }
  | { type: 'destroy' }

/* ── constants ──────────────────────────────────────────────────── */

const FRAME_SIZE = 480          // RNNoise expects exactly 480 samples
const RNNOISE_DELAY_FRAMES = 2  // measured with both builds
const PCM_SCALE  = 32767.0      // RNNoise works with 16-bit PCM range
const RING_BITS  = 14           // 2^14 = 16 384  (power-of-2 for bitmask)
const RING_SIZE  = 1 << RING_BITS
const RING_MASK  = RING_SIZE - 1

/* ── processor ──────────────────────────────────────────────────── */

export function registerRnnoiseProcessor(createDenoiser: (wasm: ArrayBuffer | undefined) => Promise<Denoiser>): void {
  class RnnoiseProcessor extends AudioWorkletProcessor {
    private denoiser: Denoiser | null = null
    private isEnabled: boolean
    private destroyed = false
    private loadFailed = false
    private processFailureReported = false

    /* ring buffers (zero-alloc in the hot path) */
    private readonly inRing  = new Float32Array(RING_SIZE)
    private readonly outRing = new Float32Array(RING_SIZE)
    private readonly frame   = new Float32Array(FRAME_SIZE)
    private readonly dryMix = new DryMix()
    private inW = 0
    private inR = 0
    private outW = 0
    private outR = 0
    private preloaded = false

    constructor(options: AudioWorkletNodeOptions) {
      super()

      const opts = options.processorOptions as { enabled?: boolean } | undefined
      this.isEnabled = opts?.enabled ?? true

      this.port.onmessage = (e: MessageEvent<RnnoiseCommand>) => {
        const command = e.data
        if (command.type === 'set-enabled') {
          this.isEnabled = command.enabled
        } else if (command.type === 'load') {
          void this.load(command.wasm)
        } else if (command.type === 'load-failed') {
          this.loadFailed = true
        } else {
          this.destroyed = true
          this.denoiser?.destroy?.()
          this.denoiser = null
        }
      }
    }

    private async load(wasm: ArrayBuffer | undefined): Promise<void> {
      try {
        this.loadFailed = false
        const denoiser = await createDenoiser(wasm)
        if (this.destroyed) {
          denoiser.destroy?.()
          return
        }
        this.denoiser = denoiser
        this.port.postMessage({ type: 'ready' })
      } catch (err) {
        this.loadFailed = true
        this.port.postMessage({
          type: 'load-failed',
          message: err instanceof Error ? err.message : 'RNNoise WASM failed to load',
        })
        console.error('[RnnoiseProcessor] Failed to load WASM:', err)
      }
    }

    private avail(w: number, r: number): number {
      return (w - r + RING_SIZE) & RING_MASK
    }

    process(
      inputs: Float32Array[][],
      outputs: Float32Array[][],
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _parameters: Record<string, Float32Array>,
    ): boolean {
      if (this.destroyed) return false

      const input  = inputs[0]?.[0]
      const output = outputs[0]?.[0]
      if (!input || !output) return true

      try {
        /* passthrough when disabled or after a confirmed load failure */
        if (!this.isEnabled || this.loadFailed) {
          output.set(input)
          return true
        }

        /* avoid leaking raw background noise during the short WASM startup window */
        if (!this.denoiser) {
          output.fill(0)
          return true
        }

        /* first run: pre-fill output ring with 1 frame of silence for latency */
        if (!this.preloaded) {
          this.outW = FRAME_SIZE
          this.preloaded = true
        }

        /* push raw mic samples into input ring */
        for (let i = 0; i < input.length; i++) {
          this.inRing[this.inW] = input[i]
          this.inW = (this.inW + 1) & RING_MASK
        }

        /* process all complete 480-sample frames */
        while (this.avail(this.inW, this.inR) >= FRAME_SIZE) {
          for (let j = 0; j < FRAME_SIZE; j++) {
            this.frame[j] = this.inRing[(this.inR + j) & RING_MASK] * PCM_SCALE
          }
          this.inR = (this.inR + FRAME_SIZE) & RING_MASK

          // What went in two frames before the current one is what comes out now.
          const originalFrom = this.inR - (1 + RNNOISE_DELAY_FRAMES) * FRAME_SIZE + RING_SIZE
          const from = this.dryMix.gain
          const to = this.dryMix.next(this.denoiser.processFrame(this.frame))

          for (let j = 0; j < FRAME_SIZE; j++) {
            const dryGain = from + ((to - from) * j) / FRAME_SIZE
            const denoised = this.frame[j] / PCM_SCALE
            const original = this.inRing[(originalFrom + j) & RING_MASK]
            this.outRing[(this.outW + j) & RING_MASK] = denoised + dryGain * (original - denoised)
          }
          this.outW = (this.outW + FRAME_SIZE) & RING_MASK
        }

        /* drain processed samples into output buffer */
        const ready = this.avail(this.outW, this.outR)
        const toRead = Math.min(output.length, ready)
        for (let i = 0; i < toRead; i++) {
          output[i] = this.outRing[(this.outR + i) & RING_MASK]
        }
        this.outR = (this.outR + toRead) & RING_MASK

        /* fill any underflow tail with silence */
        for (let i = toRead; i < output.length; i++) {
          output[i] = 0
        }
      } catch (err) {
        if (!this.processFailureReported) {
          this.processFailureReported = true
          this.port.postMessage({
            type: 'process-failed',
            message: err instanceof Error ? err.message : 'RNNoise process loop failed',
          })
        }
        console.error('[RnnoiseProcessor] Exception in process loop:', err)
        output.set(input)
      }

      return true
    }
  }

  registerProcessor('rnnoise-processor', RnnoiseProcessor)
}
