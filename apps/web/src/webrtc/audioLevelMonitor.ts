/**
 * Lights other participants' speaking rings. Each received microphone feeds a small AudioWorklet
 * processor (`voxpery-remote-speaking`, voice-processing-worklet.ts) that measures the level on
 * the audio thread and posts only when speaking starts or ends, so the main thread runs no timer
 * per participant and the detection keeps working while the page is hidden.
 *
 * LiveKit does not forward the RTP audio-level header extension to subscribers, so
 * `RTCRtpReceiver.getSynchronizationSources()` carries no level to read instead.
 */

import { createRemoteSpeakingNode, loadVoiceProcessingWorklet } from './voiceProcessingWorklet'

// ── Shared AudioContext for remote monitors ──
// Browsers limit concurrent AudioContexts (~6), so every remote monitor shares one context.
let _sharedRemoteCtx: AudioContext | null = null
let _sharedRemoteCtxRefCount = 0

function acquireRemoteAudioContext(): AudioContext | null {
  if (_sharedRemoteCtx && _sharedRemoteCtx.state !== 'closed') {
    _sharedRemoteCtxRefCount++
    if (_sharedRemoteCtx.state === 'suspended') void _sharedRemoteCtx.resume().catch(() => {})
    return _sharedRemoteCtx
  }
  try {
    const AudioCtor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return null
    _sharedRemoteCtx = new AudioCtor()
    _sharedRemoteCtxRefCount = 1
    if (_sharedRemoteCtx.state === 'suspended') void _sharedRemoteCtx.resume().catch(() => {})
    return _sharedRemoteCtx
  } catch {
    return null
  }
}

function releaseRemoteAudioContext(): void {
  _sharedRemoteCtxRefCount = Math.max(0, _sharedRemoteCtxRefCount - 1)
  if (_sharedRemoteCtxRefCount === 0 && _sharedRemoteCtx) {
    try { void _sharedRemoteCtx.close().catch(() => {}) } catch { /* ignore */ }
    _sharedRemoteCtx = null
  }
}

/** Reports when the participant whose microphone `stream` carries starts or stops speaking. */
export function startRemoteSpeakingMonitor(
  stream: MediaStream,
  onSpeakingChange: (speaking: boolean) => void,
): () => void {
  if (stream.getAudioTracks().length === 0) return () => {}
  const context = acquireRemoteAudioContext()
  if (!context) return () => {}

  let stopped = false
  let source: MediaStreamAudioSourceNode | null = null
  let detector: ReturnType<typeof createRemoteSpeakingNode> | null = null

  void loadVoiceProcessingWorklet(context).then(() => {
    if (stopped || context.state === 'closed') return
    try {
      detector = createRemoteSpeakingNode(context)
      source = context.createMediaStreamSource(stream)
    } catch {
      detector?.destroy()
      detector = null
      return
    }
    source.connect(detector.node)
    detector.onSpeakingChange((speaking) => {
      if (!stopped) onSpeakingChange(speaking)
    })
  }).catch(() => {
    // Without the worklet the ring stays off; the call itself is unaffected.
  })

  return () => {
    if (stopped) return
    stopped = true
    try { source?.disconnect() } catch { /* ignore */ }
    detector?.destroy()
    releaseRemoteAudioContext()
  }
}
