/**
 * Lights other participants' speaking rings. Each received microphone feeds a small AudioWorklet
 * processor (`voxpery-remote-speaking`, voice-processing-worklet.ts) that measures the level on
 * the audio thread and posts only when speaking starts or ends, so the main thread runs no timer
 * per participant and the detection keeps working while the page is hidden.
 *
 * LiveKit does not forward the RTP audio-level header extension to subscribers, so
 * `RTCRtpReceiver.getSynchronizationSources()` carries no level to read instead.
 *
 * The processors run in the page's one AudioContext (sharedAudioContext.ts), next to the
 * microphone chain, instead of a context of their own.
 */

import { holdSharedAudioContext } from '../sharedAudioContext'
import { createRemoteSpeakingNode, loadVoiceProcessingWorklet } from './voiceProcessingWorklet'

/** Reports when the participant whose microphone `stream` carries starts or stops speaking. */
export function startRemoteSpeakingMonitor(
  stream: MediaStream,
  onSpeakingChange: (speaking: boolean) => void,
): () => void {
  if (stream.getAudioTracks().length === 0) return () => {}
  const { context, release } = holdSharedAudioContext()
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
    release()
  }
}
