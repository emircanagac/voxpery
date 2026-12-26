import { useCallback, useRef } from 'react'
import type { RnnoiseNode } from '../rnnoise'
import { playVoiceCueStack, type VoiceCueKind } from '../../audioCues'
import { getSharedAudioContext } from '../../sharedAudioContext'
import { createMicProcessingGraph, type MicProcessingGraph } from '../micProcessingGraph'
import { applyMicTrackProcessingConstraints, buildMicProcessingConstraints } from '../../voiceDevices'
import { shouldUseLightweightMobileVoicePipeline } from '../mobileVoicePipeline'
import {
    roundVoiceDiagnosticNumber,
    toVoiceAudioContextDiagnostics,
    toVoiceProcessingConstraintsDiagnostics,
    toVoiceTrackSettingsDiagnostics,
    updateVoiceDiagnostics,
} from '../voiceDiagnostics'

const SOUND_KEY = 'voxpery-settings-sound-enabled'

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
    const graphRef = useRef<MicProcessingGraph | null>(null)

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

    // Build the mic send pipeline: source -> micProcessingGraph -> volume -> destination.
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

        const ctx = getAudioContext()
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
        rnnoiseRef.current?.destroy()
        rnnoiseRef.current = null
        const graph = await createMicProcessingGraph(ctx, source, noiseSuppressionEnabled, isCurrent)
        if (noiseSuppressionEnabled && graph.rnnoise.getStatus() === 'failed') {
            void applyMicTrackProcessingConstraints(rawTrack, true, { browserDenoiser: true })
        }
        rnnoiseRef.current = graph.rnnoise
        graphRef.current = graph
        // Loaded enabled so unmuting needs no WASM load; a muted microphone passes through.
        applyRnnoiseEnabled()

        const volumeGainNode = ctx.createGain()
        volumeGainNode.gain.value = volumeFactor
        const destination = ctx.createMediaStreamDestination()
        // VAD tap: post-RNNoise, pre-volume — speaking indicator reflects
        // the denoised signal so background noise won't light up the ring.
        const vadDestination = ctx.createMediaStreamDestination()
        graph.output.connect(vadDestination)
        graph.output.connect(volumeGainNode)
        volumeGainNode.connect(destination)
        const keepAliveGain = connectSilentVoicePipelineKeepAlive(ctx, volumeGainNode)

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
            if (graphRef.current === graph) graphRef.current = null
            graph.destroy()
            for (const node of [volumeGainNode, keepAliveGain]) {
                try { node.disconnect() } catch { /* already disconnected */ }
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

        if (!graphRef.current) return false
        graphRef.current.update(noiseSuppressionEnabled)
        return true
    }, [applyRnnoiseEnabled])

    const destroyRnnoise = useCallback(() => {
        rnnoiseRef.current?.destroy()
        rnnoiseRef.current = null
        graphRef.current = null
    }, [])

    return { getAudioContext, playVoiceCue, disconnectAudioContext, buildMicSendTrack, updateMicProcessingSettings, setMicProcessingPaused, destroyRnnoise }
}
