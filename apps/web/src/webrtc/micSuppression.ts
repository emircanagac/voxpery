/**
 * Frame decisions of the microphone's low-level noise tamer: how far the residual noise floor
 * and non-speech sounds are attenuated after RNNoise. Pure functions with no browser or React
 * dependency, so the voice-processing AudioWorklet can run them on the audio thread.
 */
import type { VoiceSuppressionTuning } from './voiceInputProfile'
import { getBandAverageDb } from './voiceGate'

export function pickSuppressionValue<T>(
    tuning: VoiceSuppressionTuning,
    values: { off: T; balanced: T; high: T },
): T {
    return values[tuning]
}

function getSpeechIsolationTarget(
    frequencyData: Float32Array,
    sampleRate: number,
    fftSize: number,
    rms: number,
    lowFloorThr: number,
    openFloorThr: number,
    aggressiveIsolation: boolean,
    suppressionTuning: VoiceSuppressionTuning,
): number {
    const presenceDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 220, 1500)
    const bodyDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 180, 2400)
    const upperSpeechDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 1600, 3400)
    const highNoiseDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 3400, 7200)
    const lowNoiseDb = getBandAverageDb(frequencyData, sampleRate, fftSize, 0, 140)

    const speechLike =
        (presenceDb >= highNoiseDb - 3 && bodyDb >= highNoiseDb - 5)
        || upperSpeechDb >= highNoiseDb - 3.5
    const quietish = rms < openFloorThr * 1.35
    const boomyNoise = lowNoiseDb > bodyDb + 2.5
    const clickyNoise = highNoiseDb > presenceDb + 2.5

    if (aggressiveIsolation && clickyNoise && !speechLike) {
        return quietish
            ? pickSuppressionValue(suppressionTuning, { off: 0.86, balanced: 0.5, high: 0.3 })
            : pickSuppressionValue(suppressionTuning, { off: 0.92, balanced: 0.68, high: 0.42 })
    }
    if (aggressiveIsolation && boomyNoise && quietish) {
        return pickSuppressionValue(suppressionTuning, { off: 0.86, balanced: 0.52, high: 0.34 })
    }

    if (!speechLike) {
        if (rms <= lowFloorThr || quietish) {
            return aggressiveIsolation
                ? pickSuppressionValue(suppressionTuning, { off: 0.16, balanced: 0.16, high: 0.07 })
                : 0.16
        }
        return clickyNoise || boomyNoise
            ? (aggressiveIsolation
                ? pickSuppressionValue(suppressionTuning, { off: 0.24, balanced: 0.24, high: 0.12 })
                : 0.24)
            : (aggressiveIsolation
                ? pickSuppressionValue(suppressionTuning, { off: 0.3, balanced: 0.34, high: 0.22 })
                : 0.3)
    }

    if (rms <= lowFloorThr) {
        return aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.28, balanced: 0.48, high: 0.3 })
            : 0.28
    }
    if (rms < openFloorThr) {
        const ratio = (rms - lowFloorThr) / Math.max(1e-6, openFloorThr - lowFloorThr)
        const eased = ratio * ratio * (3 - 2 * ratio)
        if (!aggressiveIsolation) return 0.42 + eased * 0.5
        const closedGain = pickSuppressionValue(suppressionTuning, { off: 0.42, balanced: 0.64, high: 0.46 })
        const openGain = pickSuppressionValue(suppressionTuning, { off: 0.92, balanced: 0.98, high: 0.96 })
        return closedGain + eased * (openGain - closedGain)
    }

    if (clickyNoise && quietish) {
        return aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.86, balanced: 0.88, high: 0.8 })
            : 0.86
    }
    return 1
}

function isLikelySpeechFrame(
    frequencyData: Float32Array,
    sampleRate: number,
    fftSize: number,
    aggressiveIsolation: boolean,
    suppressionTuning: VoiceSuppressionTuning,
): boolean {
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
    const boomy =
        lowNoiseDb > speechBodyDb + 2.5
        && lowNoiseDb > upperSpeechDb + 3
    const scoreThreshold = aggressiveIsolation
        ? pickSuppressionValue(suppressionTuning, { off: -2.8, balanced: -2, high: -1.8 })
        : -2.8
    return score >= scoreThreshold
        && !clicky
        && !boomy
        && (!aggressiveIsolation || suppressionTuning !== 'high' || !noiseDominant)
}

export interface LiveSuppressionConfig {
    aggressiveIsolation: boolean
    suppressionTuning: VoiceSuppressionTuning
    lowFloorThr: number
    openFloorThr: number
    minFloorGain: number
    floorReleaseAlpha: number
    floorReleaseTime: number
    speechSafeFloorGain: number
    isolationAttenuationAlpha: number
    isolationRecoveryAlpha: number
    isolationAttenuationTime: number
    isolationRecoveryTime: number
}

export interface SuppressionFrameEvaluation {
    targetFloorGain: number
    targetIsolationGain: number
    likelySpeech: boolean
}

export function evaluateSuppressionFrame(
    frequencyData: Float32Array,
    sampleRate: number,
    fftSize: number,
    rms: number,
    config: LiveSuppressionConfig,
): SuppressionFrameEvaluation {
    let targetFloorGain = 1
    if (rms <= config.lowFloorThr) {
        targetFloorGain = config.minFloorGain
    } else if (rms < config.openFloorThr) {
        const ratio = (rms - config.lowFloorThr) / Math.max(1e-6, config.openFloorThr - config.lowFloorThr)
        const eased = ratio * ratio * (3 - 2 * ratio)
        targetFloorGain = config.minFloorGain + eased * (1 - config.minFloorGain)
    }

    const targetIsolationGain = getSpeechIsolationTarget(
        frequencyData,
        sampleRate,
        fftSize,
        rms,
        config.lowFloorThr,
        config.openFloorThr,
        config.aggressiveIsolation,
        config.suppressionTuning,
    )
    const likelySpeech = isLikelySpeechFrame(
        frequencyData,
        sampleRate,
        fftSize,
        config.aggressiveIsolation,
        config.suppressionTuning,
    )

    if (likelySpeech) {
        targetFloorGain = Math.max(targetFloorGain, config.speechSafeFloorGain)
    }

    return { targetFloorGain, targetIsolationGain, likelySpeech }
}
