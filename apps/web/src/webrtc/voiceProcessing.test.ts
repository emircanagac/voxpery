import { beforeEach, describe, expect, it } from 'vitest'
import { buildSuppressionConfig } from './hooks/useAudioEngine'
import { offThresholdFromOn, onThresholdFromSlider, thresholdByPreset } from './sensitivityThreshold'
import {
  ANALYSIS_FRAMES_PER_SECOND,
  MicSuppressionGate,
  REMOTE_SPEAKING_OFF_RMS,
  REMOTE_SPEAKING_ON_RMS,
  RemoteSpeakingDetector,
  SpectrumAnalyser,
  VoiceActivityDetector,
  type VoiceActivitySettings,
} from './voiceProcessing'

const SAMPLE_RATE = 48_000
const BLOCK = 128

/** Sums sines at speech-band frequencies; `level` is the overall RMS. */
function speech(level: number) {
  const tones = [375, 750, 1125, 1500, 2250]
  const amplitude = (level * Math.SQRT2) / Math.sqrt(tones.length)
  let index = 0
  return (block: Float32Array) => {
    for (let i = 0; i < block.length; i++, index++) {
      let value = 0
      for (const hz of tones) value += amplitude * Math.sin((2 * Math.PI * hz * index) / SAMPLE_RATE)
      block[i] = value
    }
  }
}

function silence(block: Float32Array) {
  block.fill(0)
}

/** Faint high-frequency hiss, the kind of residue the noise tamer pulls down. */
function hiss(level: number) {
  let index = 0
  return (block: Float32Array) => {
    for (let i = 0; i < block.length; i++, index++) {
      block[i] = level * (Math.sin((2 * Math.PI * 5_000 * index) / SAMPLE_RATE) + Math.sin((2 * Math.PI * 6_500 * index) / SAMPLE_RATE))
    }
  }
}

/** Runs `seconds` of 128-sample render quanta through `process`. */
function run(seconds: number, fill: (block: Float32Array) => void, process: (block: Float32Array) => void) {
  const block = new Float32Array(BLOCK)
  const blocks = Math.round((seconds * SAMPLE_RATE) / BLOCK)
  for (let i = 0; i < blocks; i++) {
    fill(block)
    process(block)
  }
}

function referenceSpectrumDb(samples: Float32Array): number[] {
  const n = samples.length
  const result: number[] = []
  for (let k = 0; k < n / 2; k++) {
    let real = 0
    let imag = 0
    for (let j = 0; j < n; j++) {
      const phase = (2 * Math.PI * j) / n
      const windowed = samples[j] * (0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase))
      real += windowed * Math.cos((2 * Math.PI * k * j) / n)
      imag -= windowed * Math.sin((2 * Math.PI * k * j) / n)
    }
    result.push(20 * Math.log10(Math.sqrt(real * real + imag * imag) / n))
  }
  return result
}

describe('SpectrumAnalyser', () => {
  it('matches a Blackman-windowed DFT of the latest samples, as an AnalyserNode does', () => {
    const analyser = new SpectrumAnalyser(0)
    const samples = new Float32Array(400)
    let seed = 7
    for (let i = 0; i < samples.length; i++) {
      seed = (seed * 16807) % 2147483647
      samples[i] = 0.3 * Math.sin(i * 0.21) + 0.1 * Math.sin(i * 1.3) + 0.01 * ((seed / 2147483647) - 0.5)
    }
    analyser.write(samples)
    const latest = samples.slice(samples.length - 256)
    const expected = referenceSpectrumDb(latest)
    const actual = analyser.analyse()
    expect(actual).toHaveLength(128)
    for (let k = 0; k < expected.length; k++) {
      expect(actual[k]).toBeCloseTo(expected[k], 3)
    }
    const meanSquare = latest.reduce((sum, value) => sum + value * value, 0) / latest.length
    expect(analyser.rms()).toBeCloseTo(Math.sqrt(meanSquare), 6)
  })

  it('smooths magnitudes over time with the analyser time constant', () => {
    const analyser = new SpectrumAnalyser(0.5)
    const samples = new Float32Array(256).map((_, i) => Math.sin(i * 0.5))
    analyser.write(samples)
    const instant = referenceSpectrumDb(samples)
    const first = analyser.analyse()
    expect(first[20]).toBeCloseTo(instant[20] + 20 * Math.log10(0.5), 3)
    const second = analyser.analyse()
    expect(second[20]).toBeCloseTo(instant[20] + 20 * Math.log10(0.75), 3)
  })
})

describe('VoiceActivityDetector', () => {
  const onThr = onThresholdFromSlider(thresholdByPreset('normal'))
  const settings: VoiceActivitySettings = {
    onThr,
    offThr: offThresholdFromOn(onThr),
    noiseSuppressionEnabled: true,
    aggressiveIsolation: false,
  }

  function track(detector: VoiceActivityDetector) {
    const changes: boolean[] = []
    let frames = 0
    const process = (block: Float32Array) => {
      const frame = detector.process(block)
      if (!frame) return
      frames++
      if (frame.speakingChanged) changes.push(frame.decision.speaking)
    }
    return { changes, process, frames: () => frames }
  }

  it('decides on a fixed frame clock, independent of the display', () => {
    const detector = new VoiceActivityDetector(SAMPLE_RATE, settings)
    const { process, frames } = track(detector)
    run(2, silence, process)
    expect(frames()).toBe(2 * ANALYSIS_FRAMES_PER_SECOND)
  })

  it('reports speech starting and ending once each', () => {
    const detector = new VoiceActivityDetector(SAMPLE_RATE, settings)
    const { changes, process } = track(detector)
    run(0.5, silence, process)
    expect(changes).toEqual([])
    run(0.1, speech(0.05), process)
    expect(changes).toEqual([true])
    expect(detector.speaking).toBe(true)
    run(4, silence, process)
    expect(changes).toEqual([true, false])
  })

  it('keeps speaking through the pauses between words', () => {
    const detector = new VoiceActivityDetector(SAMPLE_RATE, settings)
    const { changes, process } = track(detector)
    const voice = speech(0.05)
    run(0.6, voice, process)
    run(0.2, silence, process)
    run(0.6, voice, process)
    expect(changes).toEqual([true])
  })

  it.each([0.5, 0.05, 0.005])('ends within 0.3 seconds of silence after speech at level %s', (level) => {
    for (const aggressiveIsolation of [false, true]) {
      const detector = new VoiceActivityDetector(SAMPLE_RATE, { ...settings, aggressiveIsolation })
      const { changes, process } = track(detector)
      run(2, speech(level), process)
      run(0.24, silence, process)
      expect(changes).toEqual([true])
      run(0.06, silence, process)
      expect(changes).toEqual([true, false])
    }
  })

  it('stays closed for sound below the speaking threshold', () => {
    const detector = new VoiceActivityDetector(SAMPLE_RATE, settings)
    const { changes, process } = track(detector)
    run(1, speech(onThr * 0.3), process)
    expect(changes).toEqual([])
  })

  it('applies a new threshold without restarting', () => {
    const detector = new VoiceActivityDetector(SAMPLE_RATE, settings)
    const { changes, process } = track(detector)
    const quiet = speech(0.004)
    run(0.3, quiet, process)
    expect(changes).toEqual([true])
    run(4, silence, process)
    const strictOn = onThresholdFromSlider(thresholdByPreset('noisy'))
    detector.setSettings({ ...settings, onThr: strictOn, offThr: offThresholdFromOn(strictOn) })
    run(0.5, quiet, process)
    expect(changes).toEqual([true, false])
  })
})

describe('MicSuppressionGate', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  function render(gate: MicSuppressionGate, seconds: number, fill: (block: Float32Array) => void) {
    const isolation = new Float32Array(BLOCK)
    const floor = new Float32Array(BLOCK)
    run(seconds, fill, (block) => gate.process(block, isolation, floor, BLOCK))
    return { isolation: isolation[BLOCK - 1], floor: floor[BLOCK - 1] }
  }

  it('attenuates the residual noise floor and opens fully for speech', () => {
    const config = buildSuppressionConfig(true)
    const gate = new MicSuppressionGate(SAMPLE_RATE, { config, refinementEnabled: true })
    const quiet = render(gate, 3, hiss(1e-4))
    expect(quiet.floor).toBeCloseTo(config.minFloorGain, 2)
    expect(quiet.isolation).toBeLessThan(0.6)

    const speaking = render(gate, 0.5, speech(0.05))
    expect(speaking.floor).toBeGreaterThan(0.95)
    expect(speaking.isolation).toBeGreaterThan(0.95)
  })

  it('leaves both gains at 1 while noise suppression is off', () => {
    const config = buildSuppressionConfig(false)
    const gate = new MicSuppressionGate(SAMPLE_RATE, { config, refinementEnabled: false })
    expect(render(gate, 1, silence)).toEqual({ isolation: 1, floor: 1 })
  })

  it('keeps driving its gains while nothing is connected', () => {
    const config = buildSuppressionConfig(true)
    const gate = new MicSuppressionGate(SAMPLE_RATE, { config, refinementEnabled: true })
    const before = render(gate, 3, hiss(1e-4))
    const isolation = new Float32Array(BLOCK).fill(-1)
    const floor = new Float32Array(BLOCK).fill(-1)
    expect(gate.process(undefined, isolation, floor, BLOCK)).toBeNull()
    expect(floor[BLOCK - 1]).toBeCloseTo(before.floor, 3)
    expect(isolation[BLOCK - 1]).toBeCloseTo(before.isolation, 3)
  })
})

describe('RemoteSpeakingDetector', () => {
  /** Feeds `seconds` of audio and returns each reported change with its time in milliseconds. */
  function feed(detector: RemoteSpeakingDetector, fill: (block: Float32Array) => void, seconds: number, start = 0) {
    const changes: Array<{ at: number; speaking: boolean }> = []
    const block = new Float32Array(BLOCK)
    const blocks = Math.round((seconds * SAMPLE_RATE) / BLOCK)
    for (let i = 0; i < blocks; i++) {
      fill(block)
      const speaking = detector.process(block)
      if (speaking !== null) changes.push({ at: start + Math.round(((i + 1) * BLOCK * 1000) / SAMPLE_RATE), speaking })
    }
    return changes
  }

  it('lights on speech within one analysis frame and only reports the changes', () => {
    const detector = new RemoteSpeakingDetector(SAMPLE_RATE)
    expect(feed(detector, silence, 0.5)).toEqual([])
    const changes = feed(detector, speech(0.05), 1)
    expect(changes).toHaveLength(1)
    expect(changes[0].speaking).toBe(true)
    expect(changes[0].at).toBeLessThanOrEqual(20)
    expect(detector.speaking).toBe(true)
  })

  it('holds through a short pause and ends after the level stays low for about 250 ms', () => {
    const detector = new RemoteSpeakingDetector(SAMPLE_RATE)
    feed(detector, speech(0.05), 0.5)
    expect(feed(detector, silence, 0.15)).toEqual([])
    expect(feed(detector, speech(0.05), 0.2)).toEqual([])

    const changes = feed(detector, silence, 1)
    expect(changes).toHaveLength(1)
    expect(changes[0].speaking).toBe(false)
    expect(changes[0].at).toBeGreaterThanOrEqual(240)
    expect(changes[0].at).toBeLessThanOrEqual(310)
  })

  it('does not blink when quiet speech comes in short bursts', () => {
    const detector = new RemoteSpeakingDetector(SAMPLE_RATE)
    const voice = speech(0.02)
    let sample = 0
    // 12 ms of voice every 60 ms.
    const bursts = (block: Float32Array) => {
      voice(block)
      for (let i = 0; i < block.length; i++, sample++) if (sample % 2880 >= 576) block[i] = 0
    }
    expect(feed(detector, bursts, 3)).toHaveLength(1)
  })

  it('stays on between the off and on thresholds and ignores levels below the on threshold', () => {
    const quiet = new RemoteSpeakingDetector(SAMPLE_RATE)
    expect(feed(quiet, speech(REMOTE_SPEAKING_ON_RMS * 0.8), 1)).toEqual([])

    const talking = new RemoteSpeakingDetector(SAMPLE_RATE)
    feed(talking, speech(0.05), 0.3)
    const between = (REMOTE_SPEAKING_ON_RMS + REMOTE_SPEAKING_OFF_RMS) / 2
    expect(feed(talking, speech(between), 1)).toEqual([])
    expect(talking.speaking).toBe(true)
  })
})
