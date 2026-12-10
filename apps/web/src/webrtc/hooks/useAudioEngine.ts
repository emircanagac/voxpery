import { useCallback, useRef } from 'react'
import { createRnnoiseNode, type RnnoiseNode } from '../rnnoise'
import { playVoiceCueStack, type VoiceCueKind } from '../../audioCues'
import { getSharedAudioContext } from '../../sharedAudioContext'
import {
    getSliderFromStorage,
    getStoredSpeakingPreset,
} from '../sensitivityThreshold'
import {
    getStoredVoiceInputProfile,
    getStoredVoiceSuppressionTuning,
    shouldUseAggressiveVoiceIsolation,
    type VoiceSuppressionTuning,
} from '../voiceInputProfile'
import { pickSuppressionValue, type LiveSuppressionConfig } from '../micSuppression'
import type { MicSuppressionInit } from '../voiceProcessing'
import { createMicSuppressionNode, loadVoiceProcessingWorklet, type MicSuppressionNode } from '../voiceProcessingWorklet'
import { buildMicProcessingConstraints } from '../../voiceDevices'
import {
    isVoiceDiagnosticsEnabled,
    linearToDbDiagnostic,
    roundVoiceDiagnosticNumber,
    toVoiceAudioContextDiagnostics,
    toVoiceProcessingConstraintsDiagnostics,
    toVoiceTrackSettingsDiagnostics,
    updateVoiceDiagnostics,
} from '../voiceDiagnostics'
import { observeVoiceAudioContext, observeVoiceMicrophone } from '../voiceBackgroundLog'

const SOUND_KEY = 'voxpery-settings-sound-enabled'

export function shouldUseLightweightMobileVoicePipeline(
    navigatorTarget: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
    if (!navigatorTarget) return false
    const userAgent = navigatorTarget.userAgent.toLowerCase()
    return /android|iphone|ipad|ipod|mobile/.test(userAgent)
        || (userAgent.includes('macintosh') && navigatorTarget.maxTouchPoints > 1)
}

export type MicrophonePipelineSource = 'processed-webaudio' | 'browser-native'

export function connectSilentVoicePipelineKeepAlive(
    ctx: AudioContext,
    source: AudioNode,
): GainNode {
    const keepAliveGain = ctx.createGain()
    keepAliveGain.gain.value = 0
    source.connect(keepAliveGain)
    keepAliveGain.connect(ctx.destination)
    return keepAliveGain
}

function dbToLinear(db: number): number {
    return Math.pow(10, db / 20)
}

function thresholdDbFromSlider(slider: number): number {
    return Math.max(-100, Math.min(0, Math.round(slider - 100)))
}

interface LiveSuppressionNodes {
    ctx: AudioContext
    highPassFilter: BiquadFilterNode
    lowPassFilter: BiquadFilterNode
    deClickFilter: BiquadFilterNode
    speechPresenceFilter: BiquadFilterNode
    transientCompressor: DynamicsCompressorNode
    suppressionGate: MicSuppressionNode | null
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
            ? pickSuppressionValue(suppressionTuning, { off: -51, balanced: -54, high: -43 })
            : pickSuppressionValue(suppressionTuning, { off: -51, balanced: -50, high: -46 })),
        openFloorThr: dbToLinear(aggressiveIsolation
            ? pickSuppressionValue(suppressionTuning, { off: -40, balanced: -42, high: -31 })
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

function applySuppressionConfig(
    nodes: LiveSuppressionNodes,
    config: LiveSuppressionConfig,
) {
    const { ctx, highPassFilter, lowPassFilter, deClickFilter, speechPresenceFilter, transientCompressor } = nodes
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

const AUDIO_CONTEXT_RESUME_TIMEOUT_MS = 3000

export async function resumeVoiceAudioContext(
    ctx: AudioContext | null,
    timeoutMs: number = AUDIO_CONTEXT_RESUME_TIMEOUT_MS,
): Promise<void> {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return
    // Without a recent user gesture (for example an automatic rejoin) some engines leave
    // resume() pending instead of rejecting it, which would hold a voice join forever.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        await Promise.race([
            ctx.resume(),
            new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) }),
        ])
    } finally {
        clearTimeout(timer)
    }
    if ((ctx.state as AudioContextState) !== 'running') {
        throw new Error('Voice audio is interrupted. Return to Voxpery and tap a voice control to retry.')
    }
}

export function useAudioEngine() {
    const audioCtxRef = useRef<AudioContext | null>(null)
    const liveSuppressionConfigRef = useRef<LiveSuppressionConfig | null>(null)
    const liveSuppressionNodesRef = useRef<LiveSuppressionNodes | null>(null)
    const liveSuppressionSignatureRef = useRef<string | null>(null)

    const isSoundEnabled = useCallback(() => localStorage.getItem(SOUND_KEY) !== '0', [])

    // The page's one AudioContext (sharedAudioContext.ts); the call holds it running while it lasts.
    const getAudioContext = useCallback((): AudioContext | null => {
        const ctx = getSharedAudioContext()
        audioCtxRef.current = ctx
        return ctx
    }, [])

    const playVoiceCue = useCallback((kind: VoiceCueKind) => {
        if (!isSoundEnabled()) return
        playVoiceCueStack(kind)
    }, [isSoundEnabled])

    const disconnectAudioContext = useCallback(() => {
        if (audioCtxRef.current) {
            if (audioCtxRef.current.state !== 'closed') {
                // Optionally close the entire context when leaving, depending on architectural choice.
                // Usually audio contexts can stay alive or suspended. We'll leave it alive for rapid re-joins.
            }
        }
    }, [])

    // Build the mic send pipeline:
    // source -> speech-focused filtering -> [RNNoise] -> keyboard transient tamer -> noise floor tamer -> volume -> destination.
    const rnnoiseRef = useRef<RnnoiseNode | null>(null)
    const noiseSuppressionEnabledRef = useRef(true)
    // While the microphone is muted RNNoise passes audio through instead of denoising silence.
    const micProcessingPausedRef = useRef(false)
    const applyRnnoiseEnabled = useCallback(() => {
        rnnoiseRef.current?.setEnabled(noiseSuppressionEnabledRef.current && !micProcessingPausedRef.current)
    }, [])
    const setMicProcessingPaused = useCallback((paused: boolean) => {
        if (micProcessingPausedRef.current === paused) return
        micProcessingPausedRef.current = paused
        applyRnnoiseEnabled()
    }, [applyRnnoiseEnabled])

    const buildMicSendTrack = useCallback(async (
        sourceStream: MediaStream,
        volumeFactor: number,
        muted: boolean,
        rawMicTrackRef: React.MutableRefObject<MediaStreamTrack | null>,
        inputGainNodeRef: React.MutableRefObject<GainNode | null>,
        noiseSuppressionEnabled: boolean,
        isCurrent: () => boolean = () => true,
    ): Promise<{
        track: MediaStreamTrack
        vadStream: MediaStream
        cancelGate: () => void
        source: MicrophonePipelineSource
    }> => {
        const rawTrack = sourceStream.getAudioTracks()[0]
        if (!rawTrack) throw new Error('No microphone track available')

        rawMicTrackRef.current = rawTrack
        rawTrack.enabled = !muted
        noiseSuppressionEnabledRef.current = noiseSuppressionEnabled
        micProcessingPausedRef.current = muted
        observeVoiceMicrophone(rawTrack)

        const ctx = getAudioContext()
        if (ctx) observeVoiceAudioContext(ctx)
        if (!ctx) {
            return {
                track: rawTrack,
                vadStream: sourceStream,
                cancelGate: () => {},
                source: 'browser-native',
            }
        }
        await resumeVoiceAudioContext(ctx)
        if (!isCurrent()) throw new Error('Microphone pipeline request is no longer active')

        updateVoiceDiagnostics({
            benchmarkSchemaVersion: 1,
            captureConstraints: toVoiceProcessingConstraintsDiagnostics(
                buildMicProcessingConstraints(noiseSuppressionEnabled),
            ),
            rawMicTrackSettings: toVoiceTrackSettingsDiagnostics(rawTrack.getSettings?.()),
            audioContext: toVoiceAudioContextDiagnostics(ctx),
            inputVolume: roundVoiceDiagnosticNumber(volumeFactor, 2),
            nativeMicrophonePipeline: false,
        })

        if (shouldUseLightweightMobileVoicePipeline()) {
            // Mobile browsers already provide hardware-optimized AEC/NS. Avoid the
            // desktop RNNoise + analyser loop here so capture and playback do not
            // compete for the main thread on lower-power devices.
            const source = ctx.createMediaStreamSource(sourceStream)
            const gain = ctx.createGain()
            const destination = ctx.createMediaStreamDestination()
            gain.gain.value = volumeFactor
            source.connect(gain)
            gain.connect(destination)
            const keepAliveGain = connectSilentVoicePipelineKeepAlive(ctx, gain)
            const processedTrack = destination.stream.getAudioTracks()[0]
            if (!processedTrack) {
                source.disconnect()
                gain.disconnect()
                keepAliveGain.disconnect()
                return {
                    track: rawTrack,
                    vadStream: sourceStream,
                    cancelGate: () => {},
                    source: 'browser-native',
                }
            }
            inputGainNodeRef.current = gain
            updateVoiceDiagnostics({
                processedMicTrackSettings: toVoiceTrackSettingsDiagnostics(processedTrack.getSettings?.()),
                mobileOptimizedPipeline: true,
            })
            return {
                track: processedTrack,
                vadStream: sourceStream,
                cancelGate: () => {
                    try { source.disconnect() } catch { /* ignore */ }
                    try { gain.disconnect() } catch { /* ignore */ }
                    try { keepAliveGain.disconnect() } catch { /* ignore */ }
                },
                source: 'processed-webaudio',
            }
        }

        const source = ctx.createMediaStreamSource(sourceStream)
        const suppressionConfig = buildSuppressionConfig(noiseSuppressionEnabled)
        const { aggressiveIsolation, suppressionTuning } = suppressionConfig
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
        rnnoiseRef.current?.destroy()
        const rnnoise = await createRnnoiseNode(ctx, noiseSuppressionEnabled)
        if (!isCurrent()) {
            rnnoise.destroy()
            throw new Error('Microphone pipeline request is no longer active')
        }
        rnnoiseRef.current = rnnoise
        if (noiseSuppressionEnabled) {
            await rnnoise.waitUntilReady()
        }
        // Loaded enabled so unmuting needs no WASM load; a muted microphone passes through.
        applyRnnoiseEnabled()
        const suppressionWorkletLoaded = await suppressionWorkletReady
        if (!isCurrent()) {
            rnnoise.destroy()
            if (rnnoiseRef.current === rnnoise) rnnoiseRef.current = null
            throw new Error('Microphone pipeline request is no longer active')
        }

        // Tame sharp keyboard peaks before the final send gain.
        const transientCompressor = ctx.createDynamicsCompressor()

        const noiseFloorGainNode = ctx.createGain()
        noiseFloorGainNode.gain.value = 1
        const volumeGainNode = ctx.createGain()
        volumeGainNode.gain.value = volumeFactor
        const destination = ctx.createMediaStreamDestination()

        // VAD tap: post-RNNoise, pre-volume — speaking indicator reflects
        // the denoised signal so background noise won't light up the ring.
        const vadDestination = ctx.createMediaStreamDestination()

        // Without the worklet both gains stay at 1: the microphone works, only the tamer is off.
        let suppressionGate: MicSuppressionNode | null = null
        if (suppressionWorkletLoaded) {
            try {
                suppressionGate = createMicSuppressionNode(ctx, micSuppressionInit(suppressionConfig, noiseSuppressionEnabled))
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
        noiseFloorGainNode.connect(vadDestination) // branch for VAD after final floor suppression
        noiseFloorGainNode.connect(volumeGainNode)
        volumeGainNode.connect(destination)
        const keepAliveGain = connectSilentVoicePipelineKeepAlive(ctx, volumeGainNode)

        const liveSuppressionNodes = {
            ctx,
            highPassFilter,
            lowPassFilter,
            deClickFilter,
            speechPresenceFilter,
            transientCompressor,
            suppressionGate,
        }
        applySuppressionConfig(liveSuppressionNodes, suppressionConfig)
        liveSuppressionNodesRef.current = liveSuppressionNodes
        liveSuppressionConfigRef.current = suppressionConfig
        liveSuppressionSignatureRef.current = `${noiseSuppressionEnabled}:${aggressiveIsolation}:${suppressionTuning}`

        const processedTrack = destination.stream.getAudioTracks()[0]
        if (!processedTrack) {
            return {
                track: rawTrack,
                vadStream: sourceStream,
                cancelGate: () => {},
                source: 'browser-native',
            }
        }

        updateVoiceDiagnostics({
            processedMicTrackSettings: toVoiceTrackSettingsDiagnostics(processedTrack.getSettings?.()),
        })

        inputGainNodeRef.current = volumeGainNode

        const cancelGate = () => {
            // Detach the processor from both gains before they return to 1.
            suppressionGate?.destroy()
            if (liveSuppressionNodesRef.current === liveSuppressionNodes) {
                liveSuppressionNodesRef.current = null
                liveSuppressionConfigRef.current = null
                liveSuppressionSignatureRef.current = null
            }
            try {
                noiseFloorGainNode.gain.cancelScheduledValues(ctx.currentTime)
                noiseFloorGainNode.gain.setValueAtTime(1, ctx.currentTime)
            } catch {
                noiseFloorGainNode.gain.value = 1
            }
            try {
                speechIsolationGainNode.gain.cancelScheduledValues(ctx.currentTime)
                speechIsolationGainNode.gain.setValueAtTime(1, ctx.currentTime)
            } catch {
                speechIsolationGainNode.gain.value = 1
            }
            try {
                source.disconnect()
            } catch {
                // ignore
            }
            try {
                highPassFilter.disconnect()
            } catch {
                // ignore
            }
            try {
                noiseFloorGainNode.disconnect(vadDestination)
            } catch {
                // ignore
            }
            try {
                deClickFilter.disconnect(transientCompressor)
            } catch {
                // ignore
            }
            try {
                deClickFilter.disconnect(speechPresenceFilter)
            } catch {
                // ignore
            }
            try {
                rnnoise.node.disconnect(lowPassFilter)
            } catch {
                // ignore
            }
            try {
                lowPassFilter.disconnect(deClickFilter)
            } catch {
                // ignore
            }
            try {
                deClickFilter.disconnect()
            } catch {
                // ignore
            }
            try {
                speechPresenceFilter.disconnect()
            } catch {
                // ignore
            }
            try {
                speechIsolationGainNode.disconnect()
            } catch {
                // ignore
            }
            try {
                transientCompressor.disconnect()
            } catch {
                // ignore
            }
            try {
                noiseFloorGainNode.disconnect()
            } catch {
                // ignore
            }
            try {
                volumeGainNode.disconnect()
            } catch {
                // ignore
            }
            try {
                keepAliveGain.disconnect()
            } catch {
                // ignore
            }
        }

        return {
            track: processedTrack,
            vadStream: vadDestination.stream,
            cancelGate,
            source: 'processed-webaudio',
        }
    }, [applyRnnoiseEnabled, getAudioContext])

    const updateMicProcessingSettings = useCallback((noiseSuppressionEnabled: boolean) => {
        noiseSuppressionEnabledRef.current = noiseSuppressionEnabled
        applyRnnoiseEnabled()

        const nodes = liveSuppressionNodesRef.current
        if (!nodes) return false

        const nextConfig = buildSuppressionConfig(noiseSuppressionEnabled)
        const nextSignature = `${noiseSuppressionEnabled}:${nextConfig.aggressiveIsolation}:${nextConfig.suppressionTuning}`
        if (liveSuppressionSignatureRef.current === nextSignature) {
            return true
        }

        applySuppressionConfig(nodes, nextConfig)
        nodes.suppressionGate?.update(micSuppressionInit(nextConfig, noiseSuppressionEnabled))
        liveSuppressionConfigRef.current = nextConfig
        liveSuppressionSignatureRef.current = nextSignature
        return true
    }, [applyRnnoiseEnabled])

    const destroyRnnoise = useCallback(() => {
        rnnoiseRef.current?.destroy()
        rnnoiseRef.current = null
        liveSuppressionNodesRef.current = null
        liveSuppressionConfigRef.current = null
        liveSuppressionSignatureRef.current = null
    }, [])

    return { getAudioContext, playVoiceCue, disconnectAudioContext, buildMicSendTrack, updateMicProcessingSettings, setMicProcessingPaused, destroyRnnoise }
}
