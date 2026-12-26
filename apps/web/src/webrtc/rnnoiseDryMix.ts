/**
 * How much of the original microphone sound is mixed back into RNNoise's output.
 *
 * RNNoise takes parts of quiet or echo-cancelled speech for noise and removes them, which is heard
 * as words cut short. While it hears speech, some of the original stays in: a cut then becomes a
 * short dip. Between words almost nothing is mixed in, so fans and keyboards stay as quiet as before.
 *
 * Pure code with no browser dependency, so it can be bundled into the worklet and tested.
 */

/** -14 dB: covered by the speaker's own voice. */
export const SPEECH_DRY_GAIN = 0.2
/** -30 dB. */
export const IDLE_DRY_GAIN = 0.03
const SPEECH_PROBABILITY = 0.5
/** 200 ms: RNNoise loses its own speech decision in the parts that it cuts. */
const HOLD_FRAMES = 20

export class DryMix {
  gain = IDLE_DRY_GAIN
  private heldFrames = 0

  /** The gain for the frame in which RNNoise heard speech with this probability. */
  next(speechProbability: number): number {
    if (speechProbability >= SPEECH_PROBABILITY) this.heldFrames = HOLD_FRAMES
    else if (this.heldFrames > 0) this.heldFrames--
    this.gain = this.heldFrames > 0 ? SPEECH_DRY_GAIN : IDLE_DRY_GAIN
    return this.gain
  }
}
