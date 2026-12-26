/**
 * The microphone's processing chain on computers:
 * speech-focused filtering -> [RNNoise] -> keyboard transient tamer -> noise floor tamer.
 *
 * It takes any BaseAudioContext, so the release check (`voice-check/`) runs this same chain on
 * recorded speech in an OfflineAudioContext.
 */
import { getSliderFromStorage, getStoredSpeakingPreset } from './sensitivityThreshold'
import {
    getStoredVoiceInputProfile,
    getStoredVoiceSuppressionTuning,
    shouldUseAggressiveVoiceIsolation,
    type VoiceSuppressionTuning,
} from './voiceInputProfile'
import { pickSuppressionValue, type LiveSuppressionConfig } from './micSuppression'
import { createRnnoiseNode, type RnnoiseNode } from './rnnoise'
import type { MicSuppressionInit } from './voiceProcessing'
import { createMicSuppressionNode, loadVoiceProcessingWorklet, type MicSuppressionNode } from './voiceProcessingWorklet'
import {
    isVoiceDiagnosticsEnabled,
    linearToDbDiagnostic,
    roundVoiceDiagnosticNumber,
    updateVoiceDiagnostics,
} from './voiceDiagnostics'

function dbToLinear(db: number): number {
    return Math.pow(10, db / 20)
}

function thresholdDbFromSlider(slider: number): number {
    return Math.max(-100, Math.min(0, Math.round(slider - 100)))
}

function micSuppressionInit(config: LiveSuppressionConfig, noiseSuppressionEnabled: boolean): MicSuppressionInit {
    return {
        settings: { config, refinementEnabled: noiseSuppressionEnabled },
        diagnostics: isVoiceDiagnosticsEnabled(),
    }
}

export interface LiveSuppressionFilterConfig {
    highPassHz: number
    lowPassHz: number
    deClickGainDb: number
    speechPresenceGainDb: number
    compressorThresholdDb: number
    compressorKneeDb: number
    compressorRatio: number
    compressorAttackSec: number
    compressorReleaseSec: number
}

export function buildSuppressionFilterConfig(
    aggressiveIsolation: boolean,
    suppressionTuning: VoiceSuppressionTuning,
): LiveSuppressionFilterConfig {
    return {
        highPassHz: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 120, balanced: 110, high: 145 })
            : pickSuppressionValue(suppressionTuning, { off: 120, balanced: 125, high: 145 }),
        lowPassHz: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 7200, balanced: 7600, high: 5600 })
            : pickSuppressionValue(suppressionTuning, { off: 7200, balanced: 6200, high: 4400 }),
        deClickGainDb: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0, balanced: -1.2, high: -5 })
            : pickSuppressionValue(suppressionTuning, { off: 0, balanced: -1.8, high: -4.2 }),
        speechPresenceGainDb: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0, balanced: 0.5, high: 1 })
            : pickSuppressionValue(suppressionTuning, { off: 0, balanced: 1.1, high: 1.75 }),
        compressorThresholdDb: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: -30, balanced: -28, high: -37 })
            : pickSuppressionValue(suppressionTuning, { off: -30, balanced: -31, high: -36 }),
        compressorKneeDb: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 10, balanced: 12, high: 8 })
            : pickSuppressionValue(suppressionTuning, { off: 10, balanced: 10, high: 8 }),
        compressorRatio: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 3.5, balanced: 2.6, high: 4.8 })
            : pickSuppressionValue(suppressionTuning, { off: 3.5, balanced: 3.8, high: 5.4 }),
        compressorAttackSec: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.003, balanced: 0.004, high: 0.002 })
            : pickSuppressionValue(suppressionTuning, { off: 0.003, balanced: 0.0024, high: 0.0015 }),
        compressorReleaseSec: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.085, balanced: 0.12, high: 0.075 })
            : pickSuppressionValue(suppressionTuning, { off: 0.085, balanced: 0.082, high: 0.065 }),
    }
}

export function buildSuppressionConfig(
    noiseSuppressionEnabled: boolean,
): LiveSuppressionConfig {
    const profile = getStoredVoiceInputProfile()
    const speakingPreset = getStoredSpeakingPreset()
    const speakingThreshold = getSliderFromStorage()
    const aggressiveIsolation = shouldUseAggressiveVoiceIsolation(profile, noiseSuppressionEnabled)
    const suppressionTuning = getStoredVoiceSuppressionTuning(noiseSuppressionEnabled)

    updateVoiceDiagnostics({
        benchmarkSchemaVersion: 1,
        noiseSuppressionEnabled,
        voiceInputProfile: profile,
        speakingPreset,
        speakingThreshold,
        speakingThresholdDb: thresholdDbFromSlider(speakingThreshold),
        suppressionTuning,
        aggressiveIsolation,
    })

    return {
        aggressiveIsolation,
        suppressionTuning,
        lowFloorThr: dbToLinear(aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: -51, balanced: -62, high: -43 })
            : pickSuppressionValue(suppressionTuning, { off: -51, balanced: -50, high: -46 })),
        openFloorThr: dbToLinear(aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: -40, balanced: -52, high: -31 })
            : pickSuppressionValue(suppressionTuning, { off: -40, balanced: -38, high: -34 })),
        minFloorGain: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.12, balanced: 0.22, high: 0.035 })
            : pickSuppressionValue(suppressionTuning, { off: 0.12, balanced: 0.1, high: 0.06 }),
        floorReleaseAlpha: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.08, balanced: 0.045, high: 0.08 })
            : pickSuppressionValue(suppressionTuning, { off: 0.08, balanced: 0.075, high: 0.09 }),
        floorReleaseTime: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.06, balanced: 0.11, high: 0.07 })
            : pickSuppressionValue(suppressionTuning, { off: 0.06, balanced: 0.066, high: 0.055 }),
        speechSafeFloorGain: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 1, balanced: 0.9, high: 0.82 })
            : pickSuppressionValue(suppressionTuning, { off: 1, balanced: 0.9, high: 0.84 }),
        isolationAttenuationAlpha: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.14, balanced: 0.1, high: 0.15 })
            : 0.14,
        isolationRecoveryAlpha: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.22, balanced: 0.3, high: 0.28 })
            : 0.22,
        isolationAttenuationTime: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.06, balanced: 0.09, high: 0.075 })
            : 0.06,
        isolationRecoveryTime: aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: 0.03, balanced: 0.022, high: 0.025 })
            : 0.03,
    }
}

interface FilterNodes {
    highPassFilter: BiquadFilterNode
    lowPassFilter: BiquadFilterNode
    deClickFilter: BiquadFilterNode
    speechPresenceFilter: BiquadFilterNode
    transientCompressor: DynamicsCompressorNode
}

function applyFilterConfig(
    ctx: BaseAudioContext,
    nodes: FilterNodes,
    config: LiveSuppressionConfig,
) {
    const { highPassFilter, lowPassFilter, deClickFilter, speechPresenceFilter, transientCompressor } = nodes
    const { aggressiveIsolation, suppressionTuning } = config
    const now = ctx.currentTime
    const filterConfig = buildSuppressionFilterConfig(aggressiveIsolation, suppressionTuning)

    highPassFilter.frequency.setTargetAtTime(filterConfig.highPassHz, now, 0.03)
    lowPassFilter.frequency.setTargetAtTime(filterConfig.lowPassHz, now, 0.03)
    deClickFilter.gain.setTargetAtTime(filterConfig.deClickGainDb, now, 0.03)
    speechPresenceFilter.gain.setTargetAtTime(filterConfig.speechPresenceGainDb, now, 0.04)
    transientCompressor.threshold.setTargetAtTime(filterConfig.compressorThresholdDb, now, 0.03)
    transientCompressor.knee.setTargetAtTime(filterConfig.compressorKneeDb, now, 0.03)
    transientCompressor.ratio.setTargetAtTime(filterConfig.compressorRatio, now, 0.03)
    transientCompressor.attack.setTargetAtTime(filterConfig.compressorAttackSec, now, 0.02)
    transientCompressor.release.setTargetAtTime(filterConfig.compressorReleaseSec, now, 0.03)
}

export interface MicProcessingGraph {
    /** The processed voice, before the input volume. */
    output: AudioNode
    rnnoise: RnnoiseNode
    /** Applies the stored voice settings without rebuilding the chain. */
    update: (noiseSuppressionEnabled: boolean) => void
    destroy: () => void
}

export async function createMicProcessingGraph(
    ctx: BaseAudioContext,
    source: AudioNode,
    noiseSuppressionEnabled: boolean,
    isCurrent: () => boolean = () => true,
): Promise<MicProcessingGraph> {
    const config = buildSuppressionConfig(noiseSuppressionEnabled)
    const highPassFilter = ctx.createBiquadFilter()
    highPassFilter.type = 'highpass'
    highPassFilter.Q.value = 0.9
    const lowPassFilter = ctx.createBiquadFilter()
    lowPassFilter.type = 'lowpass'
    lowPassFilter.Q.value = 0.8
    const deClickFilter = ctx.createBiquadFilter()
    deClickFilter.type = 'highshelf'
    deClickFilter.frequency.value = 3200
    const speechPresenceFilter = ctx.createBiquadFilter()
    speechPresenceFilter.type = 'peaking'
    speechPresenceFilter.frequency.value = 1850
    speechPresenceFilter.Q.value = 1.05
    const speechIsolationGainNode = ctx.createGain()
    speechIsolationGainNode.gain.value = 1

    // The noise tamer runs on the audio thread; load it while RNNoise starts.
    const suppressionWorkletReady = loadVoiceProcessingWorklet(ctx).then(() => true, () => false)

    // RNNoise ML denoiser (bypasses transparently when disabled)
    const rnnoise = await createRnnoiseNode(ctx, noiseSuppressionEnabled)
    if (isCurrent() && noiseSuppressionEnabled) await rnnoise.waitUntilReady()
    const suppressionWorkletLoaded = isCurrent() && await suppressionWorkletReady
    if (!isCurrent()) {
        rnnoise.destroy()
        throw new Error('Microphone pipeline request is no longer active')
    }

    // Tame sharp keyboard peaks before the final send gain.
    const transientCompressor = ctx.createDynamicsCompressor()
    const noiseFloorGainNode = ctx.createGain()
    noiseFloorGainNode.gain.value = 1

    // Without the worklet both gains stay at 1: the microphone works, only the tamer is off.
    let suppressionGate: MicSuppressionNode | null = null
    if (suppressionWorkletLoaded) {
        try {
            suppressionGate = createMicSuppressionNode(ctx, micSuppressionInit(config, noiseSuppressionEnabled))
        } catch {
            suppressionGate = null
        }
    }

    source.connect(highPassFilter)
    highPassFilter.connect(rnnoise.node)
    rnnoise.node.connect(lowPassFilter)
    lowPassFilter.connect(deClickFilter)
    if (suppressionGate) {
        deClickFilter.connect(suppressionGate.node)
        suppressionGate.connectGains(speechIsolationGainNode.gain, noiseFloorGainNode.gain)
        suppressionGate.onReport((report) => {
            updateVoiceDiagnostics({
                liveProcessing: {
                    rmsDb: linearToDbDiagnostic(report.rms),
                    floorGain: roundVoiceDiagnosticNumber(report.floorGain, 3),
                    isolationGain: roundVoiceDiagnosticNumber(report.isolationGain, 3),
                    likelySpeech: report.likelySpeech,
                },
            })
        })
    }
    deClickFilter.connect(speechPresenceFilter)
    speechPresenceFilter.connect(speechIsolationGainNode)
    speechIsolationGainNode.connect(transientCompressor)
    transientCompressor.connect(noiseFloorGainNode)

    const filters = { highPassFilter, lowPassFilter, deClickFilter, speechPresenceFilter, transientCompressor }
    applyFilterConfig(ctx, filters, config)
    const signature = (enabled: boolean, { aggressiveIsolation, suppressionTuning }: LiveSuppressionConfig) =>
        `${enabled}:${aggressiveIsolation}:${suppressionTuning}`
    let appliedSignature = signature(noiseSuppressionEnabled, config)

    return {
        output: noiseFloorGainNode,
        rnnoise,
        update(enabled) {
            const nextConfig = buildSuppressionConfig(enabled)
            const nextSignature = signature(enabled, nextConfig)
            if (nextSignature === appliedSignature) return
            appliedSignature = nextSignature
            applyFilterConfig(ctx, filters, nextConfig)
            suppressionGate?.update(micSuppressionInit(nextConfig, enabled))
        },
        destroy() {
            suppressionGate?.destroy()
            for (const node of [
                source, highPassFilter, rnnoise.node, lowPassFilter, deClickFilter, speechPresenceFilter,
                speechIsolationGainNode, transientCompressor, noiseFloorGainNode,
            ]) {
                try { node.disconnect() } catch { /* already disconnected */ }
            }
        },
    }
}
