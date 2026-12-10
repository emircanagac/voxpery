/**
 * AudioWorklet processors of the microphone pipeline, loaded by voiceProcessingWorklet.ts.
 *
 * - `voxpery-mic-suppression` analyses the cleaned microphone signal and drives the noise tamer's
 *   two gains through its outputs, which are connected to the GainNodes' `gain` parameters.
 * - `voxpery-voice-activity` decides whether the user is speaking and posts only the changes.
 * - `voxpery-remote-speaking` does the same for one other participant's received microphone.
 *
 * Both run on the audio thread: they keep working while the page is hidden or the window is
 * minimized, and the call no longer needs an animation-frame loop.
 */

/* AudioWorklet global scope (not in the DOM lib). */
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: AudioWorkletNodeOptions)
}
declare function registerProcessor(
  name: string,
  processorCtor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor,
): void
declare const sampleRate: number
declare const currentTime: number

import {
  DIAGNOSTICS_INTERVAL_SECONDS,
  FLOOR_GAIN_OUTPUT,
  ISOLATION_GAIN_OUTPUT,
  MIC_SUPPRESSION_PROCESSOR,
  MicSuppressionGate,
  REMOTE_SPEAKING_PROCESSOR,
  RemoteSpeakingDetector,
  VOICE_ACTIVITY_PROCESSOR,
  VoiceActivityDetector,
  type MicSuppressionCommand,
  type MicSuppressionInit,
  type MicSuppressionReport,
  type RemoteSpeakingCommand,
  type RemoteSpeakingReport,
  type VoiceActivityCommand,
  type VoiceActivityInit,
  type VoiceActivityReport,
} from './voiceProcessing'

class MicSuppressionProcessor extends AudioWorkletProcessor {
  private readonly gate: MicSuppressionGate
  private diagnostics: boolean
  private nextDiagnosticsAt = 0
  private alive = true

  constructor(options: AudioWorkletNodeOptions) {
    super(options)
    const init = options.processorOptions as MicSuppressionInit
    this.gate = new MicSuppressionGate(sampleRate, init.settings)
    this.diagnostics = init.diagnostics
    this.port.onmessage = (event: MessageEvent<MicSuppressionCommand>) => {
      const command = event.data
      if (command.type === 'settings') {
        this.gate.setSettings(command.settings)
        this.diagnostics = command.diagnostics
      } else if (command.type === 'destroy') {
        this.alive = false
      }
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (!this.alive) return false
    const input = inputs[0]?.[0]
    const isolationOut = outputs[ISOLATION_GAIN_OUTPUT]?.[0]
    const floorOut = outputs[FLOOR_GAIN_OUTPUT]?.[0]
    const length = isolationOut?.length ?? floorOut?.length ?? 0
    const frame = this.gate.process(input, isolationOut, floorOut, length)
    if (frame && this.diagnostics && currentTime >= this.nextDiagnosticsAt) {
      this.nextDiagnosticsAt = currentTime + DIAGNOSTICS_INTERVAL_SECONDS
      const report: MicSuppressionReport = { type: 'diagnostics', ...frame }
      this.port.postMessage(report)
    }
    return true
  }
}

class VoiceActivityProcessor extends AudioWorkletProcessor {
  private readonly detector: VoiceActivityDetector
  private diagnostics: boolean
  private nextDiagnosticsAt = 0
  private alive = true

  constructor(options: AudioWorkletNodeOptions) {
    super(options)
    const init = options.processorOptions as VoiceActivityInit
    this.detector = new VoiceActivityDetector(sampleRate, init.settings)
    this.diagnostics = init.diagnostics
    this.port.onmessage = (event: MessageEvent<VoiceActivityCommand>) => {
      const command = event.data
      if (command.type === 'settings') {
        this.detector.setSettings(command.settings)
        this.diagnostics = command.diagnostics
      } else if (command.type === 'destroy') {
        this.alive = false
      }
    }
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.alive) return false
    const input = inputs[0]?.[0]
    if (!input) return true
    const frame = this.detector.process(input)
    if (!frame) return true
    if (frame.speakingChanged) {
      const report: VoiceActivityReport = { type: 'speaking', speaking: frame.decision.speaking }
      this.port.postMessage(report)
    }
    if (this.diagnostics && (frame.speakingChanged || currentTime >= this.nextDiagnosticsAt)) {
      this.nextDiagnosticsAt = currentTime + DIAGNOSTICS_INTERVAL_SECONDS
      const report: VoiceActivityReport = {
        type: 'diagnostics',
        speaking: frame.decision.speaking,
        rms: frame.rms,
        smoothedRms: frame.decision.smoothedRms,
        openFrames: frame.decision.openFrames,
        belowFrames: frame.decision.belowFrames,
      }
      this.port.postMessage(report)
    }
    return true
  }
}

class RemoteSpeakingProcessor extends AudioWorkletProcessor {
  private readonly detector = new RemoteSpeakingDetector(sampleRate)
  private alive = true

  constructor(options: AudioWorkletNodeOptions) {
    super(options)
    this.port.onmessage = (event: MessageEvent<RemoteSpeakingCommand>) => {
      if (event.data.type === 'destroy') this.alive = false
    }
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.alive) return false
    const input = inputs[0]?.[0]
    if (!input) return true
    const speaking = this.detector.process(input)
    if (speaking !== null) {
      const report: RemoteSpeakingReport = { type: 'speaking', speaking }
      this.port.postMessage(report)
    }
    return true
  }
}

registerProcessor(MIC_SUPPRESSION_PROCESSOR, MicSuppressionProcessor)
registerProcessor(VOICE_ACTIVITY_PROCESSOR, VoiceActivityProcessor)
registerProcessor(REMOTE_SPEAKING_PROCESSOR, RemoteSpeakingProcessor)
