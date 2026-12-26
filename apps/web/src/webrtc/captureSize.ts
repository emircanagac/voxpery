export type CaptureSize = { width: number; height: number }

const FIRST_FRAME_TIMEOUT_MS = 3_000

/**
 * The size of the pictures a capture really delivers. Chrome's `getSettings()` reports the size a
 * screen share asked for (1920x1080 for a smaller window), so this waits for a frame.
 */
export async function readCaptureSize(track: MediaStreamTrack, timeoutMs = FIRST_FRAME_TIMEOUT_MS): Promise<CaptureSize> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  const size = await new Promise<CaptureSize | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    const read = () => {
      if (!video.videoWidth || !video.videoHeight) return
      clearTimeout(timer)
      resolve({ width: video.videoWidth, height: video.videoHeight })
    }
    video.addEventListener('loadeddata', read)
    video.addEventListener('resize', read)
    video.srcObject = new MediaStream([track])
    video.play()?.catch(() => undefined)
  })
  video.srcObject = null
  if (size) return size
  const { width, height } = track.getSettings()
  return { width: width || 1920, height: height || 1080 }
}
