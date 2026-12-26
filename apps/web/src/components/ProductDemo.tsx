import { useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import demoPosterUrl from '../assets/voxpery-demo.jpg?url'
import demoVideoUrl from '../assets/voxpery-demo.mp4?url'
import productPreviewUrl from '../assets/voxpery.png?url'
import { useMediaQuery } from '../hooks/useMediaQuery'

/** The browser's data saver, where it has one. */
const savesData = () => Boolean((navigator as { connection?: { saveData?: boolean } }).connection?.saveData)

/**
 * The silent, looping demo of the landing page. The still picture takes its place where the system
 * asks for less motion, the browser saves data, or the video cannot play (the desktop app has no
 * copy of it).
 */
export default function ProductDemo() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const lessMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [stillOnly, setStillOnly] = useState(savesData)
  const [paused, setPaused] = useState(false)

  if (lessMotion || stillOnly) {
    return <img src={productPreviewUrl} alt="Voxpery voice channel interface" width={1920} height={1080} />
  }

  const toggle = () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => { })
    else video.pause()
  }

  return (
    <>
      <video
        ref={videoRef}
        src={demoVideoUrl}
        poster={demoPosterUrl}
        width={1600}
        height={900}
        aria-label="Voxpery demo: chatting, joining a voice channel and watching a shared screen"
        autoPlay
        loop
        muted
        playsInline
        disablePictureInPicture
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onError={() => setStillOnly(true)}
      />
      <button type="button" className="about-demo-toggle" aria-label={paused ? 'Play the demo' : 'Pause the demo'} onClick={toggle}>
        {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
      </button>
    </>
  )
}
