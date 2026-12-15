export function attachMediaStreamPreview(video: HTMLVideoElement, stream: MediaStream) {
  const tracks = stream.getTracks()
  const previewStream = typeof MediaStream === 'function' ? new MediaStream(tracks) : stream
  video.srcObject = previewStream

  const play = () => {
    void video.play().catch(() => { })
  }

  video.addEventListener('loadeddata', play, { once: true })
  video.addEventListener('loadedmetadata', play, { once: true })
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) play()

  const retryTimer = setTimeout(play, 150)

  return () => {
    clearTimeout(retryTimer)
    video.removeEventListener('loadeddata', play)
    video.removeEventListener('loadedmetadata', play)
    if (video.srcObject === previewStream) {
      video.srcObject = null
    }
  }
}

/** Frame rates of the sharer's own preview: while Voxpery is in front, and while another program is. */
const SHARE_PREVIEW_FPS = 30
const SHARE_PREVIEW_BACKGROUND_FPS = 15

/**
 * Shows the sharer their own screen share at a lower frame rate than viewers get. Every preview
 * frame makes the browser draw the window again: at 60 fps that cost about a quarter of a CPU core
 * next to a game on the other screen. The limit sits on a copy of the capture track, which leaves
 * the published one at its own rate. Only Chromium is known to keep the two apart, so other
 * browsers show the capture itself.
 */
export function attachScreenSharePreview(video: HTMLVideoElement, stream: MediaStream) {
  const captured = stream.getVideoTracks()[0]
  if (!captured || typeof captured.clone !== 'function' || !/\bChrom(?:e|ium)\/\d/.test(navigator.userAgent)) {
    return attachMediaStreamPreview(video, stream)
  }
  const preview = captured.clone()
  const limit = () => {
    const fps = document.hasFocus() ? SHARE_PREVIEW_FPS : SHARE_PREVIEW_BACKGROUND_FPS
    // Keeps the capture's size limits: without them the copy could ask for the screen's full size.
    void preview.applyConstraints({ ...captured.getConstraints(), frameRate: { ideal: fps, max: fps } }).catch(() => { })
  }
  limit()
  window.addEventListener('focus', limit)
  window.addEventListener('blur', limit)
  const detach = attachMediaStreamPreview(video, new MediaStream([preview]))

  return () => {
    window.removeEventListener('focus', limit)
    window.removeEventListener('blur', limit)
    detach()
    // A copy left running would keep the screen captured after the share ends.
    preview.stop()
  }
}
