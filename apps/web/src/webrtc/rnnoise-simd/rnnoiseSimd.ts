import type { Denoiser } from '../rnnoise-worklet-processor'

const FRAME_SIZE = 480

/** What rnnoise-simd.wasm exports (rnnoise/build.sh); it needs nothing from outside. */
interface RnnoiseExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  _initialize: () => void
  malloc: (bytes: number) => number
  rnnoise_create: (model: number) => number
  rnnoise_process_frame: (state: number, output: number, input: number) => number
}

/** The instance has a memory of its own, which goes with it. */
export async function createSimdDenoiser(wasm: BufferSource): Promise<Denoiser> {
  const { instance } = await WebAssembly.instantiate(wasm)
  const { memory, _initialize, malloc, rnnoise_create, rnnoise_process_frame } = instance.exports as RnnoiseExports
  _initialize()
  const state = rnnoise_create(0)
  const samples = malloc(FRAME_SIZE * Float32Array.BYTES_PER_ELEMENT)
  if (!state || !samples) throw new Error('RNNoise could not be set up')
  // The memory never grows, so the view stays valid.
  const shared = new Float32Array(memory.buffer, samples, FRAME_SIZE)
  return {
    processFrame(frame) {
      shared.set(frame)
      const voice = rnnoise_process_frame(state, samples, samples)
      frame.set(shared)
      return voice
    },
  }
}
