/** What the microphone's processing chain did to recorded speech, compared 10 ms by 10 ms. */
export interface SpeechCut {
  /** Median gain on speech, in dB. */
  gainDb: number
  /** Share of the speech, in percent, that came out over 12 dB below the median gain. */
  cutPercent: number
}

const FRAME_MS = 10
const MAX_DELAY_MS = 100

/** Energy per millisecond. */
function energies(samples: Float32Array, sampleRate: number): Float64Array {
  const size = sampleRate / 1000
  const result = new Float64Array(Math.floor(samples.length / size))
  for (let i = 0; i < result.length * size; i++) result[Math.floor(i / size)] += samples[i] ** 2
  return result
}

function toDb(energy: number): number {
  return 10 * Math.log10(energy + 1e-12)
}

function median(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
}

/** The delay of the chain, in ms: where both loudness curves fit best. */
function findDelay(spoken: Float64Array, sent: Float64Array): number {
  let best = 0
  let bestScore = -Infinity
  for (let delay = 0; delay <= MAX_DELAY_MS; delay++) {
    let score = 0
    for (let i = 0; i + delay < sent.length && i < spoken.length; i++) {
      score += Math.sqrt(spoken[i] * sent[i + delay])
    }
    if (score > bestScore) {
      bestScore = score
      best = delay
    }
  }
  return best
}

export function measureSpeechCut(spokenSamples: Float32Array, sentSamples: Float32Array, sampleRate: number): SpeechCut {
  const spoken = energies(spokenSamples, sampleRate)
  const sent = energies(sentSamples, sampleRate)
  const delay = findDelay(spoken, sent)
  const frames: { spoken: number; sent: number }[] = []
  for (let start = 0; start + delay + FRAME_MS <= sent.length && start + FRAME_MS <= spoken.length; start += FRAME_MS) {
    const sum = (from: Float64Array, at: number) => from.subarray(at, at + FRAME_MS).reduce((a, b) => a + b, 0)
    frames.push({ spoken: toDb(sum(spoken, start)), sent: toDb(sum(sent, start + delay)) })
  }
  const loudest = [...frames].sort((a, b) => b.spoken - a.spoken)[Math.floor(frames.length * 0.05)].spoken
  const gains = frames.filter((frame) => frame.spoken > loudest - 20).map((frame) => frame.sent - frame.spoken)
  const gainDb = median(gains)
  return { gainDb, cutPercent: (100 * gains.filter((gain) => gain < gainDb - 12).length) / gains.length }
}
