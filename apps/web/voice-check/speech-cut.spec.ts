import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { SpeechCut } from './speechCut'

// The limits sit between the chain before RNNoise kept part of the original (1.2%, 6.7 dB quieter for
// quiet speech, 5.9%) and after (0.3%, no quieter, 4.9%). The chain runs offline, so results repeat.

/** Runs the app's own microphone chain (`micProcessingGraph.ts`) on a recording. */
async function process(page: Page, recording: string, levelDb: number): Promise<SpeechCut> {
  await page.route('**/voice-check-audio/*', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!
    return route.fulfill({ body: readFileSync(new URL(`./fixtures/${name}`, import.meta.url)) })
  })
  await page.goto('/')
  const result = await page.evaluate(async ({ recording, levelDb }) => {
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { createMicProcessingGraph } = await load('/src/webrtc/micProcessingGraph.ts')
    const { measureSpeechCut } = await load('/voice-check/speechCut.ts')
    const RATE = 48_000
    const decode = async (name: string) => {
      const file = await (await fetch(`/voice-check-audio/${name}.flac`)).arrayBuffer()
      return new OfflineAudioContext(1, 1, RATE).decodeAudioData(file)
    }
    // Both signals are compared in the range that carries most of a voice.
    const voiceBand = async (build: (ctx: OfflineAudioContext) => Promise<AudioNode>, length: number) => {
      const ctx = new OfflineAudioContext(1, length, RATE)
      const lowCut = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 200 })
      const highCut = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1000 })
      ;(await build(ctx)).connect(lowCut).connect(highCut).connect(ctx.destination)
      return (await ctx.startRendering()).getChannelData(0)
    }
    const play = (ctx: OfflineAudioContext, buffer: AudioBuffer) => {
      const source = new AudioBufferSourceNode(ctx, { buffer })
      const level = new GainNode(ctx, { gain: 10 ** (levelDb / 20) })
      source.connect(level)
      source.start()
      return level
    }

    const [speech, microphone] = await Promise.all([decode('speech'), decode(recording)])
    const spoken = await voiceBand(async (ctx) => play(ctx, speech), speech.length)
    let denoiser = ''
    const sent = await voiceBand(async (ctx) => {
      const graph = await createMicProcessingGraph(ctx, play(ctx, microphone), true)
      denoiser = graph.rnnoise.getStatus()
      return graph.output
    }, speech.length)
    return { denoiser, ...measureSpeechCut(spoken, sent, RATE) }
  }, { recording, levelDb })
  expect(result.denoiser).toBe('ready')
  console.log(`${recording} at ${levelDb} dB: gain ${result.gainDb.toFixed(1)} dB, cut ${result.cutPercent.toFixed(1)}%`)
  return result
}

test('keeps normal speech whole', async ({ page }) => {
  expect((await process(page, 'speech', 0)).cutPercent).toBeLessThan(1)
})

test('keeps quiet speech whole and as loud as normal speech', async ({ page }) => {
  const normal = await process(page, 'speech', 0)
  const quiet = await process(page, 'speech', -20)
  expect(quiet.cutPercent).toBeLessThan(2)
  expect(quiet.gainDb).toBeGreaterThan(normal.gainDb - 3)
})

test('keeps speech whole while someone else talks', async ({ page }) => {
  expect((await process(page, 'speech-echo-cancelled', -10)).cutPercent).toBeLessThan(5.5)
})
