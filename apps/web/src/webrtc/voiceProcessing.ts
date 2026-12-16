/**
 * Microphone analysis that runs on the audio thread (voice-processing-worklet.ts): the local
 * speaking decision and the noise tamer's gains. It reproduces what the main thread used to read
 * from AnalyserNodes once per animation frame, at a fixed frame rate instead, so it keeps working
 * while the page is hidden and does not tie the call to the display's refresh rate.
 *
 * Pure code with no browser or React dependency, so it can be bundled into the worklet and tested.
 */
import { evaluateVoiceGateFrame, type VoiceGateFrameResult } from './voiceGate'
import { evaluateSuppressionFrame, type LiveSuppressionConfig } from './micSuppression'

export const MIC_SUPPRESSION_PROCESSOR = 'voxpery-mic-suppression'
export const VOICE_ACTIVITY_PROCESSOR = 'voxpery-voice-activity'
export const REMOTE_SPEAKING_PROCESSOR = 'voxpery-remote-speaking'
/** Outputs of the suppression processor, each a mono control signal for one GainNode's gain. */
export const ISOLATION_GAIN_OUTPUT = 0
export const FLOOR_GAIN_OUTPUT = 1

/** Samples per analysis, as in the AnalyserNodes this replaces (`fftSize`). */
export const ANALYSIS_FFT_SIZE = 256
/**
 * Analysis frames per second. The gate counts frames (consecutive speech frames to open, hold
 * frames before closing); these counts were tuned against a 60 Hz animation-frame loop.
 */
export const ANALYSIS_FRAMES_PER_SECOND = 60
/** Diagnostics, when enabled, are reported at most this often. */
export const DIAGNOSTICS_INTERVAL_SECONDS = 0.75

const VOICE_ACTIVITY_SMOOTHING = 0.16
const SUPPRESSION_SMOOTHING = 0.88
const FLOOR_ATTACK_ALPHA = 0.38
const FLOOR_ATTACK_TIME_SECONDS = 0.016

/**
 * Keeps the latest `fftSize` samples and analyses them like an AnalyserNode: time-domain RMS and
 * a Blackman-windowed FFT whose magnitudes are smoothed over time and returned in decibels.
 */
export class SpectrumAnalyser {
    readonly fftSize: number
    /** Decibels per bin (`fftSize / 2` bins), updated by `analyse()`. */
    readonly frequencyData: Float32Array
    private readonly smoothingTimeConstant: number
    private readonly samples: Float32Array
    private writeIndex = 0
    private readonly window: Float32Array
    private readonly real: Float64Array
    private readonly imag: Float64Array
    private readonly smoothed: Float64Array
    private readonly bitReversed: Uint32Array
    private readonly cosTable: Float64Array
    private readonly sinTable: Float64Array

    constructor(smoothingTimeConstant: number, fftSize = ANALYSIS_FFT_SIZE) {
        if (fftSize < 2 || (fftSize & (fftSize - 1)) !== 0) {
            throw new Error('fftSize must be a power of two')
        }
        this.fftSize = fftSize
        this.smoothingTimeConstant = smoothingTimeConstant
        this.samples = new Float32Array(fftSize)
        this.window = new Float32Array(fftSize)
        for (let n = 0; n < fftSize; n++) {
            const phase = (2 * Math.PI * n) / fftSize
            this.window[n] = 0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase)
        }
        this.real = new Float64Array(fftSize)
        this.imag = new Float64Array(fftSize)
        this.smoothed = new Float64Array(fftSize / 2)
        this.frequencyData = new Float32Array(fftSize / 2)
        const bits = Math.log2(fftSize)
        this.bitReversed = new Uint32Array(fftSize)
        for (let i = 0; i < fftSize; i++) {
            let reversed = 0
            for (let bit = 0; bit < bits; bit++) reversed |= ((i >> bit) & 1) << (bits - 1 - bit)
            this.bitReversed[i] = reversed
        }
        this.cosTable = new Float64Array(fftSize / 2)
        this.sinTable = new Float64Array(fftSize / 2)
        for (let k = 0; k < fftSize / 2; k++) {
            this.cosTable[k] = Math.cos((2 * Math.PI * k) / fftSize)
            this.sinTable[k] = Math.sin((2 * Math.PI * k) / fftSize)
        }
    }

    write(input: Float32Array): void {
        const mask = this.fftSize - 1
        for (let i = 0; i < input.length; i++) {
            this.samples[this.writeIndex] = input[i]
            this.writeIndex = (this.writeIndex + 1) & mask
        }
    }

    rms(): number {
        let sum = 0
        for (let i = 0; i < this.fftSize; i++) sum += this.samples[i] * this.samples[i]
        return Math.sqrt(sum / this.fftSize)
    }

    analyse(): Float32Array {
        const n = this.fftSize
        const mask = n - 1
        for (let i = 0; i < n; i++) {
            // Oldest sample first, as the analyser's time-domain buffer.
            const target = this.bitReversed[i]
            this.real[target] = this.samples[(this.writeIndex + i) & mask] * this.window[i]
            this.imag[target] = 0
        }
        for (let size = 2; size <= n; size <<= 1) {
            const half = size >> 1
            const step = n / size
            for (let start = 0; start < n; start += size) {
                for (let k = 0; k < half; k++) {
                    const cos = this.cosTable[k * step]
                    const sin = this.sinTable[k * step]
                    const even = start + k
                    const odd = even + half
                    const oddReal = this.real[odd] * cos + this.imag[odd] * sin
                    const oddImag = this.imag[odd] * cos - this.real[odd] * sin
                    this.real[odd] = this.real[even] - oddReal
                    this.imag[odd] = this.imag[even] - oddImag
                    this.real[even] += oddReal
                    this.imag[even] += oddImag
                }
            }
        }
        const tau = this.smoothingTimeConstant
        for (let k = 0; k < n / 2; k++) {
            const magnitude = Math.sqrt(this.real[k] * this.real[k] + this.imag[k] * this.imag[k]) / n
            const value = tau * this.smoothed[k] + (1 - tau) * magnitude
            this.smoothed[k] = Number.isFinite(value) ? value : 0
            this.frequencyData[k] = this.smoothed[k] > 0 ? 20 * Math.log10(this.smoothed[k]) : -Infinity
        }
        return this.frequencyData
    }
}

function samplesPerFrame(sampleRate: number): number {
    return Math.max(1, Math.round(sampleRate / ANALYSIS_FRAMES_PER_SECOND))
}

export interface VoiceActivitySettings {
    onThr: number
    offThr: number
    noiseSuppressionEnabled: boolean
    aggressiveIsolation: boolean
}

export interface VoiceActivityFrame {
    rms: number
    decision: VoiceGateFrameResult
    speakingChanged: boolean
}

/** The local speaking decision (`evaluateVoiceGateFrame`) on a fixed frame clock. */
export class VoiceActivityDetector {
    speaking = false
    private readonly analyser = new SpectrumAnalyser(VOICE_ACTIVITY_SMOOTHING)
    private readonly sampleRate: number
    private readonly frameSamples: number
    private settings: VoiceActivitySettings
    private pendingSamples = 0
    private openFrames = 0
    private belowFrames = 0
    private smoothedRms = 0

    constructor(sampleRate: number, settings: VoiceActivitySettings) {
        this.sampleRate = sampleRate
        this.frameSamples = samplesPerFrame(sampleRate)
        this.settings = settings
    }

    setSettings(settings: VoiceActivitySettings): void {
        this.settings = settings
    }

    /** Feeds mono samples and returns the decision when they complete an analysis frame. */
    process(input: Float32Array): VoiceActivityFrame | null {
        this.analyser.write(input)
        this.pendingSamples += input.length
        if (this.pendingSamples < this.frameSamples) return null
        this.pendingSamples %= this.frameSamples

        const rms = this.analyser.rms()
        const decision = evaluateVoiceGateFrame({
            rms,
            frequencyData: this.analyser.analyse(),
            sampleRate: this.sampleRate,
            fftSize: this.analyser.fftSize,
            onThr: this.settings.onThr,
            offThr: this.settings.offThr,
            noiseSuppressionEnabled: this.settings.noiseSuppressionEnabled,
            aggressiveIsolation: this.settings.aggressiveIsolation,
            speaking: this.speaking,
            openFrames: this.openFrames,
            belowFrames: this.belowFrames,
            smoothedRms: this.smoothedRms,
        })
        this.openFrames = decision.openFrames
        this.belowFrames = decision.belowFrames
        this.smoothedRms = decision.smoothedRms
        const speakingChanged = decision.speaking !== this.speaking
        this.speaking = decision.speaking
        return { rms, decision, speakingChanged }
    }
}

/** Other participants' speaking is decided this often, as the AnalyserNode timer did. */
const REMOTE_SPEAKING_INTERVAL_SECONDS = 0.05
/** How long the level must stay below the off threshold before speaking ends. */
const REMOTE_SPEAKING_HOLD_SECONDS = 0.22
/**
 * Received audio may be quieter than the sender's own microphone after their noise filtering, so
 * a low fixed threshold lets normal-volume speech light the ring reliably.
 */
export const REMOTE_SPEAKING_ON_RMS = 0.005
export const REMOTE_SPEAKING_OFF_RMS = Math.max(0.001, REMOTE_SPEAKING_ON_RMS * 0.35)

/**
 * Whether another participant speaks: the RMS of the latest `ANALYSIS_FFT_SIZE` samples, read
 * every 50 ms, with hysteresis and a hold so short pauses between words keep the ring on.
 */
export class RemoteSpeakingDetector {
    speaking = false
    private readonly samples = new Float32Array(ANALYSIS_FFT_SIZE)
    private writeIndex = 0
    private readonly intervalSamples: number
    private readonly holdTicks: number
    private pendingSamples = 0
    private belowTicks = 0

    constructor(sampleRate: number) {
        this.intervalSamples = Math.max(1, Math.round(sampleRate * REMOTE_SPEAKING_INTERVAL_SECONDS))
        this.holdTicks = Math.max(1, Math.ceil(REMOTE_SPEAKING_HOLD_SECONDS / REMOTE_SPEAKING_INTERVAL_SECONDS - 1e-9))
    }

    /** Feeds mono samples; returns the new state when speaking starts or ends, otherwise null. */
    process(input: Float32Array): boolean | null {
        const size = this.samples.length
        const start = Math.max(0, input.length - size)
        for (let i = start; i < input.length; i++) {
            this.samples[this.writeIndex] = input[i]
            this.writeIndex = (this.writeIndex + 1) % size
        }
        this.pendingSamples += input.length
        if (this.pendingSamples < this.intervalSamples) return null
        this.pendingSamples %= this.intervalSamples

        let sum = 0
        for (let i = 0; i < size; i++) sum += this.samples[i] * this.samples[i]
        const rms = Math.sqrt(sum / size)
        if (rms >= REMOTE_SPEAKING_ON_RMS) {
            this.belowTicks = 0
            if (this.speaking) return null
            this.speaking = true
            return true
        }
        if (!this.speaking) return null
        if (rms >= REMOTE_SPEAKING_OFF_RMS) {
            this.belowTicks = 0
            return null
        }
        this.belowTicks += 1
        if (this.belowTicks < this.holdTicks) return null
        this.belowTicks = 0
        this.speaking = false
        return false
    }
}

export interface MicSuppressionSettings {
    config: LiveSuppressionConfig
    /** Off when noise suppression is off: both gains then return to 1. */
    refinementEnabled: boolean
}

export interface MicSuppressionFrame {
    rms: number
    floorGain: number
    isolationGain: number
    likelySpeech: boolean
}

/**
 * The noise tamer: decides once per analysis frame how far to attenuate the residual noise floor
 * and non-speech sounds, then moves each gain toward its target sample by sample with the time
 * constant the main thread used for `setTargetAtTime`.
 */
export class MicSuppressionGate {
    private readonly analyser = new SpectrumAnalyser(SUPPRESSION_SMOOTHING)
    private readonly sampleRate: number
    private readonly frameSamples: number
    private settings: MicSuppressionSettings
    private pendingSamples = 0
    private floorGain = 1
    private isolationGain = 1
    private floorOutput = 1
    private isolationOutput = 1
    private floorCoefficient: number
    private isolationCoefficient: number

    constructor(sampleRate: number, settings: MicSuppressionSettings) {
        this.sampleRate = sampleRate
        this.frameSamples = samplesPerFrame(sampleRate)
        this.settings = settings
        this.floorCoefficient = this.coefficient(FLOOR_ATTACK_TIME_SECONDS)
        this.isolationCoefficient = this.coefficient(settings.config.isolationRecoveryTime)
    }

    setSettings(settings: MicSuppressionSettings): void {
        this.settings = settings
    }

    /**
     * Analyses `input` (absent while nothing is connected) and writes `length` samples of each
     * gain. Returns the frame decision when one was made.
     */
    process(
        input: Float32Array | undefined,
        isolationOut: Float32Array | undefined,
        floorOut: Float32Array | undefined,
        length: number,
    ): MicSuppressionFrame | null {
        let frame: MicSuppressionFrame | null = null
        if (input) {
            this.analyser.write(input)
            this.pendingSamples += input.length
            if (this.pendingSamples >= this.frameSamples) {
                this.pendingSamples %= this.frameSamples
                frame = this.updateTargets()
            }
        }
        for (let i = 0; i < length; i++) {
            this.isolationOutput += (this.isolationGain - this.isolationOutput) * this.isolationCoefficient
            this.floorOutput += (this.floorGain - this.floorOutput) * this.floorCoefficient
            if (isolationOut) isolationOut[i] = this.isolationOutput
            if (floorOut) floorOut[i] = this.floorOutput
        }
        return frame
    }

    private coefficient(timeConstantSeconds: number): number {
        return 1 - Math.exp(-1 / (Math.max(timeConstantSeconds, 1e-4) * this.sampleRate))
    }

    private updateTargets(): MicSuppressionFrame {
        const rms = this.analyser.rms()
        const frequencyData = this.analyser.analyse()
        const { config, refinementEnabled } = this.settings
        let targetFloorGain = 1
        let targetIsolationGain = 1
        let likelySpeech = false
        if (refinementEnabled) {
            const evaluation = evaluateSuppressionFrame(frequencyData, this.sampleRate, this.analyser.fftSize, rms, config)
            targetFloorGain = evaluation.targetFloorGain
            targetIsolationGain = evaluation.targetIsolationGain
            likelySpeech = evaluation.likelySpeech
        }

        const floorAlpha = targetFloorGain > this.floorGain ? FLOOR_ATTACK_ALPHA : config.floorReleaseAlpha
        this.floorGain = floorAlpha * targetFloorGain + (1 - floorAlpha) * this.floorGain
        this.floorCoefficient = this.coefficient(
            targetFloorGain > this.floorGain ? FLOOR_ATTACK_TIME_SECONDS : config.floorReleaseTime,
        )

        const recovering = targetIsolationGain > this.isolationGain
        const isolationAlpha = recovering ? config.isolationRecoveryAlpha : config.isolationAttenuationAlpha
        this.isolationGain = isolationAlpha * targetIsolationGain + (1 - isolationAlpha) * this.isolationGain
        this.isolationCoefficient = this.coefficient(
            recovering ? config.isolationRecoveryTime : config.isolationAttenuationTime,
        )

        return { rms, floorGain: this.floorGain, isolationGain: this.isolationGain, likelySpeech }
    }
}

export interface MicSuppressionInit {
    settings: MicSuppressionSettings
    diagnostics: boolean
}

export interface VoiceActivityInit {
    settings: VoiceActivitySettings
    diagnostics: boolean
}

/** Main thread to processor. */
export type MicSuppressionCommand =
    | ({ type: 'settings' } & MicSuppressionInit)
    | { type: 'destroy' }

export type VoiceActivityCommand =
    | ({ type: 'settings' } & VoiceActivityInit)
    | { type: 'destroy' }

export type RemoteSpeakingCommand = { type: 'destroy' }
export type RemoteSpeakingReport = { type: 'speaking'; speaking: boolean }

/** Processor to main thread. */
export type MicSuppressionReport = { type: 'diagnostics' } & MicSuppressionFrame

export type VoiceActivityReport =
    | { type: 'speaking'; speaking: boolean }
    | {
        type: 'diagnostics'
        speaking: boolean
        rms: number
        smoothedRms: number
        openFrames: number
        belowFrames: number
    }
