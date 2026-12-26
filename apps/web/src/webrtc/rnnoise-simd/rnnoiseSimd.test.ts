import { beforeAll, describe, expect, it } from 'vitest'
import type { Denoiser } from '../rnnoise-worklet-processor'
import wasmDataUrl from './rnnoise-simd.wasm?url&inline'
import { createSimdDenoiser } from './rnnoiseSimd'

const FRAME_SIZE = 480
const RATE = 48_000

/** A buzzing voice of 14 harmonics that comes and goes twice a second, in room noise. */
function voiceInNoise(frames: number): Float32Array {
  let seed = 1
  const noise = () => { seed = (seed * 16_807) % 2_147_483_647; return seed / 2_147_483_647 - 0.5 }
  return Float32Array.from({ length: frames * FRAME_SIZE }, (_, index) => {
    const time = index / RATE
    let voice = 0
    for (let harmonic = 1; harmonic < 14; harmonic++) {
      voice += Math.sin(2 * Math.PI * (140 + 20 * Math.sin(5 * time)) * harmonic * time) / harmonic
    }
    return voice * 3500 * Math.max(0, Math.sin(4 * Math.PI * time)) + noise() * 400
  })
}

function denoise(denoiser: Denoiser, input: Float32Array) {
  const output = input.slice()
  let voice = 0
  for (let at = 0; at < output.length; at += FRAME_SIZE) voice += denoiser.processFrame(output.subarray(at, at + FRAME_SIZE))
  return { output, voice: voice / (output.length / FRAME_SIZE) }
}

describe('the SIMD build of RNNoise', () => {
  let packaged: Denoiser
  let simd: Denoiser

  beforeAll(async () => {
    const { Rnnoise } = await import('@shiguredo/rnnoise-wasm')
    packaged = (await Rnnoise.load()).createDenoiseState()
    simd = await createSimdDenoiser(await (await fetch(wasmDataUrl)).arrayBuffer())
  })

  it('denoises like the package it stands in for', () => {
    const input = voiceInNoise(300)
    const expected = denoise(packaged, input)
    const actual = denoise(simd, input)

    let difference = 0
    let energy = 0
    expected.output.forEach((sample, index) => {
      difference += (actual.output[index] - sample) ** 2
      energy += sample ** 2
    })
    expect(energy).toBeGreaterThan(0)
    // Rounding differs between the builds; 30 dB below the voice is not heard.
    expect(10 * Math.log10(difference / energy)).toBeLessThan(-30)
    expect(actual.voice).toBeCloseTo(expected.voice, 1)
  })
})
