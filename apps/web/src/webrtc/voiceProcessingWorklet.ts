import workletUrl from './voice-processing-worklet.ts?worker&url'
import {
    FLOOR_GAIN_OUTPUT,
    ISOLATION_GAIN_OUTPUT,
    MIC_SUPPRESSION_PROCESSOR,
    REMOTE_SPEAKING_PROCESSOR,
    VOICE_ACTIVITY_PROCESSOR,
    type MicSuppressionCommand,
    type MicSuppressionInit,
    type MicSuppressionReport,
    type RemoteSpeakingCommand,
    type RemoteSpeakingReport,
    type VoiceActivityCommand,
    type VoiceActivityInit,
    type VoiceActivityReport,
} from './voiceProcessing'

const loadedContexts = new WeakMap<BaseAudioContext, Promise<void>>()

/** Registers the voice-processing processors in `ctx` once; a failed load can be retried. */
export function loadVoiceProcessingWorklet(ctx: BaseAudioContext): Promise<void> {
    let loading = loadedContexts.get(ctx)
    if (!loading) {
        loading = ctx.audioWorklet
            ? ctx.audioWorklet.addModule(workletUrl)
            : Promise.reject(new Error('AudioWorklet is not available'))
        loadedContexts.set(ctx, loading)
        loading.catch(() => {
            if (loadedContexts.get(ctx) === loading) loadedContexts.delete(ctx)
        })
    }
    return loading
}

export interface MicSuppressionNode {
    node: AudioWorkletNode
    /** Drives both gains from the processor; their own values are set to 0 so only it counts. */
    connectGains(isolationGain: AudioParam, floorGain: AudioParam): void
    update(init: MicSuppressionInit): void
    onReport(listener: ((report: MicSuppressionReport) => void) | null): void
    destroy(): void
}

/** The noise tamer: needs `loadVoiceProcessingWorklet(ctx)` to have resolved. */
export function createMicSuppressionNode(ctx: BaseAudioContext, init: MicSuppressionInit): MicSuppressionNode {
    const node = new AudioWorkletNode(ctx, MIC_SUPPRESSION_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 2,
        outputChannelCount: [1, 1],
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions: init,
    })
    const post = (command: MicSuppressionCommand) => node.port.postMessage(command)
    return {
        node,
        connectGains(isolationGain, floorGain) {
            isolationGain.value = 0
            floorGain.value = 0
            node.connect(isolationGain, ISOLATION_GAIN_OUTPUT)
            node.connect(floorGain, FLOOR_GAIN_OUTPUT)
        },
        update(next) {
            post({ type: 'settings', ...next })
        },
        onReport(listener) {
            node.port.onmessage = listener
                ? (event: MessageEvent<MicSuppressionReport>) => listener(event.data)
                : null
        },
        destroy() {
            node.port.onmessage = null
            post({ type: 'destroy' })
            try { node.disconnect() } catch { /* already disconnected */ }
        },
    }
}

export interface VoiceActivityNode {
    node: AudioWorkletNode
    update(init: VoiceActivityInit): void
    onReport(listener: ((report: VoiceActivityReport) => void) | null): void
    destroy(): void
}

/** The local speaking detector: needs `loadVoiceProcessingWorklet(ctx)` to have resolved. */
export function createVoiceActivityNode(ctx: BaseAudioContext, init: VoiceActivityInit): VoiceActivityNode {
    const node = new AudioWorkletNode(ctx, VOICE_ACTIVITY_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions: init,
    })
    const post = (command: VoiceActivityCommand) => node.port.postMessage(command)
    return {
        node,
        update(next) {
            post({ type: 'settings', ...next })
        },
        onReport(listener) {
            node.port.onmessage = listener
                ? (event: MessageEvent<VoiceActivityReport>) => listener(event.data)
                : null
        },
        destroy() {
            node.port.onmessage = null
            post({ type: 'destroy' })
        },
    }
}

export interface RemoteSpeakingNode {
    node: AudioWorkletNode
    onSpeakingChange(listener: ((speaking: boolean) => void) | null): void
    destroy(): void
}

/** Another participant's speaking detector: needs `loadVoiceProcessingWorklet(ctx)` to have resolved. */
export function createRemoteSpeakingNode(ctx: BaseAudioContext): RemoteSpeakingNode {
    const node = new AudioWorkletNode(ctx, REMOTE_SPEAKING_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
    })
    const post = (command: RemoteSpeakingCommand) => node.port.postMessage(command)
    return {
        node,
        onSpeakingChange(listener) {
            node.port.onmessage = listener
                ? (event: MessageEvent<RemoteSpeakingReport>) => listener(event.data.speaking)
                : null
        },
        destroy() {
            node.port.onmessage = null
            post({ type: 'destroy' })
        },
    }
}
