export interface SpeechFrameScore {
  score: number
  clicky: boolean
  noiseDominant: boolean
}

export interface VoiceGateFrameInput {
  rms: number
  frequencyData: Float32Array
  sampleRate: number
  fftSize: number
  onThr: number
  offThr: number
  noiseSuppressionEnabled: boolean
  aggressiveIsolation: boolean
  speaking: boolean
  openFrames: number
  belowFrames: number
}

export interface VoiceGateFrameResult {
  speaking: boolean
  openFrames: number
  belowFrames: number
  speechFrame: SpeechFrameScore
  openFramesRequired: number
  effectiveOffThr: number
}

export function getBandAverageDb(
  frequencyData: Float32Array,
  sampleRate: number,
  fftSize: number,
  minHz: number,
  maxHz: number,
): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || fftSize <= 0 || maxHz <= minHz) return -100
  const nyquist = sampleRate / 2
  const clampedMin = Math.max(0, Math.min(minHz, nyquist))
  const clampedMax = Math.max(clampedMin, Math.min(maxHz, nyquist))
  const binWidth = sampleRate / fftSize
  const start = Math.max(0, Math.floor(clampedMin / binWidth))
  const end = Math.min(frequencyData.length - 1, Math.ceil(clampedMax / binWidth))
  let sum = 0
  let count = 0
  for (let i = start; i <= end; i++) {
    const value = frequencyData[i]
    if (!Number.isFinite(value)) continue
    sum += value
    count++
  }
  return count > 0 ? sum / count : -100
}

export function getSpeechFrameScore(
  frequencyData: Float32Array,
  sampleRate: number,
  fftSize: number,
): SpeechFrameScore {
  const presenceDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 220, 1400)
  const speechBodyDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 180, 2200)
  const upperSpeechDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 1600, 3200)
  const highNoiseDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 2800, 7200)
  const lowNoiseDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 0, 140)

  const score = Math.max(
    presenceDb - highNoiseDb,
    speechBodyDb - highNoiseDb + 0.8,
    upperSpeechDb - highNoiseDb - 0.6,
  )
  const clicky =
    highNoiseDb > presenceDb + 3.2
    && highNoiseDb > speechBodyDb + 4.2
    && lowNoiseDb < speechBodyDb - 6
  const noiseDominant =
    highNoiseDb > presenceDb + 2.2
    && highNoiseDb > speechBodyDb + 2.8
    && upperSpeechDb < highNoiseDb + 1.2
  return { score, clicky, noiseDominant }
}

/**
 * Speaking ends once the level has stayed below the off threshold for this many analysis frames
 * (267 ms at 60 frames per second). Shorter holds blink between words. Used for the user's own
 * speaking light and for everyone else's, so both screens show the same.
 */
export const SPEAKING_HOLD_FRAMES = 16

export function evaluateVoiceGateFrame(input: VoiceGateFrameInput): VoiceGateFrameResult {
  const {
    rms,
    frequencyData,
    sampleRate,
    fftSize,
    onThr,
    offThr,
    noiseSuppressionEnabled,
    aggressiveIsolation,
    speaking,
    openFrames,
    belowFrames,
  } = input

  const speechFrame = getSpeechFrameScore(frequencyData, sampleRate, fftSize)
  const speechLike = aggressiveIsolation
    ? speechFrame.score >= -0.8 && !speechFrame.clicky && !speechFrame.noiseDominant
    : speechFrame.score >= -2.4 && !speechFrame.noiseDominant
  const openFramesRequired = aggressiveIsolation ? 3 : noiseSuppressionEnabled ? 2 : 1
  const effectiveOffThr = Math.max(
    offThr,
    onThr * (aggressiveIsolation ? 0.36 : noiseSuppressionEnabled ? 0.3 : 0.24),
  )
  const strongOnset = rms >= onThr * (aggressiveIsolation ? 1.65 : 1.16)
  const shouldOpen = (rms >= onThr && speechLike)
    || (strongOnset && !speechFrame.clicky && !speechFrame.noiseDominant && (!aggressiveIsolation || speechFrame.score >= -0.4))
  const frame = { speechFrame, openFramesRequired, effectiveOffThr }

  if (shouldOpen) {
    const nextOpenFrames = openFrames + 1
    return { ...frame, speaking: speaking || nextOpenFrames >= openFramesRequired, openFrames: nextOpenFrames, belowFrames: 0 }
  }
  if (!speaking) return { ...frame, speaking: false, openFrames: 0, belowFrames: 0 }

  // Once speech is open only the level ends it: a single frame that looks "clicky" must not
  // interrupt a word. The level is the raw one; an average of it kept the light on for over a second.
  const nextBelowFrames = rms >= effectiveOffThr ? 0 : belowFrames + 1
  const ended = nextBelowFrames >= SPEAKING_HOLD_FRAMES
  return { ...frame, speaking: !ended, openFrames: 0, belowFrames: ended ? 0 : nextBelowFrames }
}
