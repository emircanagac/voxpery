// For browsers without WebAssembly SIMD. The package carries its WebAssembly inside this file.
// The polyfill must run before the package.
import './rnnoise-worklet-polyfill'
import { Rnnoise } from '@shiguredo/rnnoise-wasm'
import { registerRnnoiseProcessor } from './rnnoise-worklet-processor'

registerRnnoiseProcessor(async () => (await Rnnoise.load()).createDenoiseState())
