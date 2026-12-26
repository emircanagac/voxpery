import { createSimdDenoiser } from './rnnoise-simd/rnnoiseSimd'
import { registerRnnoiseProcessor } from './rnnoise-worklet-processor'

registerRnnoiseProcessor((wasm) => createSimdDenoiser(wasm!))
