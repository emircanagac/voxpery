import { useEffect, useState, type CSSProperties } from 'react'

export const STAGE_TILE_ASPECT = 16 / 9
/** Participant strip tiles under a focused stream (16:9); phones use the smaller size. */
export const THEATER_STRIP_TILE = { width: 160, height: 90 }
export const THEATER_STRIP_TILE_MOBILE = { width: 120, height: 68 }

/**
 * How many of `count` strip tiles to show on the strip's single line: all of them when they fit,
 * otherwise one less than fits, leaving that slot for the "+N" tile.
 */
export function stripVisibleCount(count: number, lineWidth: number, tileWidth: number, gap: number): number {
  if (count <= 0 || lineWidth <= 0) return Math.max(0, count)
  const capacity = Math.max(1, Math.floor((lineWidth + gap) / (tileWidth + gap)))
  return count <= capacity ? count : capacity - 1
}

export interface StageBox {
  width: number
  height: number
  gap: number
}

export interface StageGridFit {
  columns: number
  tileWidth: number
  tileHeight: number
}

/**
 * Picks the column count that gives the largest tiles of the given aspect inside the stage. When
 * even the best fit is smaller than `minTileWidth`, tiles keep that width and the stage scrolls.
 */
export function fitStageGrid(
  count: number,
  box: StageBox,
  minTileWidth: number,
  aspect: number = STAGE_TILE_ASPECT,
): StageGridFit | null {
  const { width, height, gap } = box
  if (count <= 0 || width <= 0 || height <= 0) return null
  let best: StageGridFit | null = null
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns)
    const tileWidth = Math.min(
      (width - gap * (columns - 1)) / columns,
      ((height - gap * (rows - 1)) / rows) * aspect,
    )
    if (tileWidth > 0 && (!best || tileWidth > best.tileWidth)) {
      best = { columns, tileWidth, tileHeight: tileWidth / aspect }
    }
  }
  if (best && best.tileWidth < minTileWidth) {
    const columns = Math.max(1, Math.min(count, Math.floor((width + gap) / (minTileWidth + gap))))
    const tileWidth = (width - gap * (columns - 1)) / columns
    best = { columns, tileWidth, tileHeight: tileWidth / aspect }
  }
  return best && {
    columns: best.columns,
    tileWidth: Math.floor(best.tileWidth),
    tileHeight: Math.floor(best.tileHeight),
  }
}

/**
 * Inline grid style for a measured stage: columns and rows sized to the fitted 16:9 tile.
 *
 * On phones a row grows past that height for a tile whose content needs more room (the stream
 * and hidden-camera tiles with their "Watching" row and button), so the content stays inside the
 * tile instead of spilling over its neighbours; the stage then scrolls. A fixed track minimum
 * only grows into free space, which a full stage does not have, and a fixed track maximum clamps
 * a tile's content-based minimum, so phone rows use `fit-content(<tile height>)`: the content
 * sets the minimum, and no row grows past the tile height for spare room. The other tiles keep
 * the 16:9 height through `--stage-row-min` (see responsive.css). Desktop rows stay fixed.
 */
export function stageGridStyle(fit: StageGridFit, mobile: boolean): CSSProperties {
  const style: CSSProperties = {
    gridTemplateColumns: `repeat(${fit.columns}, ${fit.tileWidth}px)`,
    gridAutoRows: mobile ? `fit-content(${fit.tileHeight}px)` : `${fit.tileHeight}px`,
    justifyContent: 'center',
    alignContent: 'safe center',
  }
  if (mobile) (style as Record<string, string>)['--stage-row-min'] = `${fit.tileHeight}px`
  return style
}

/**
 * Largest frame with the stream's own aspect that fits inside a tile, so a stream that is not
 * 16:9 (a window or a screen minus its taskbar) is not letterboxed inside a 16:9 frame.
 */
export function fitMediaFrame(aspect: number, width: number, height: number): { width: number; height: number } {
  if (!(aspect > 0) || width <= 0 || height <= 0) return { width: Math.floor(width), height: Math.floor(height) }
  return width / height > aspect
    ? { width: Math.floor(height * aspect), height: Math.floor(height) }
    : { width: Math.floor(width), height: Math.floor(width / aspect) }
}

/**
 * A frame smaller than this on either side carries no picture: Windows hands out such placeholder
 * frames (1x1 and the like) for a shared window that is minimized or not drawn.
 */
export const MIN_PICTURE_FRAME_PX = 16
/** How long a new stream may take for its first real picture before viewers are told why. */
export const FIRST_PICTURE_TIMEOUT_MS = 3000

/** The stream's aspect from a frame, or null for a placeholder frame without a picture. */
export function streamFrameAspect(width: number, height: number): number | null {
  if (!(width >= MIN_PICTURE_FRAME_PX) || !(height >= MIN_PICTURE_FRAME_PX)) return null
  return Math.round((width / height) * 1000) / 1000
}

/**
 * Whether a stream shows no picture: its current frame is a placeholder, or no real frame has
 * arrived since it started. A stream that showed a picture and then stays still is not reported:
 * a window whose content does not change sends no new frames either.
 */
export function streamPictureMissing(stream: {
  startedAt: number
  now: number
  frameWidth: number
  frameHeight: number
  sawPicture: boolean
}): boolean {
  if (stream.frameWidth > 0 && stream.frameHeight > 0 && streamFrameAspect(stream.frameWidth, stream.frameHeight) === null) {
    return true
  }
  return !stream.sawPicture && stream.now - stream.startedAt >= FIRST_PICTURE_TIMEOUT_MS
}

/**
 * Aspect ratios of the videos inside the stage, keyed by their tile's `data-fullscreen-key`.
 * `loadedmetadata` and `resize` do not bubble, so they are captured on the stage instead of
 * wiring every video element.
 */
export function useStageMediaAspects(element: HTMLElement | null): Record<string, number> {
  const [aspects, setAspects] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!element) return
    const update = (event: Event) => {
      const video = event.target
      if (!(video instanceof HTMLVideoElement)) return
      // Placeholder frames keep the last known shape (16:9 before the first picture).
      const aspect = streamFrameAspect(video.videoWidth, video.videoHeight)
      if (aspect === null) return
      const key = video.closest<HTMLElement>('[data-fullscreen-key]')?.dataset.fullscreenKey
      if (!key) return
      setAspects((current) => (current[key] === aspect ? current : { ...current, [key]: aspect }))
    }
    element.addEventListener('loadedmetadata', update, true)
    element.addEventListener('resize', update, true)
    return () => {
      element.removeEventListener('loadedmetadata', update, true)
      element.removeEventListener('resize', update, true)
    }
  }, [element])
  return aspects
}

/** Content-box size and grid gap of the voice stage, tracked while it is mounted. */
export function useStageBox(element: HTMLElement | null): StageBox | null {
  const [box, setBox] = useState<StageBox | null>(null)
  useEffect(() => {
    if (!element || typeof ResizeObserver === 'undefined') {
      setBox(null)
      return
    }
    const measure = () => {
      const style = getComputedStyle(element)
      const px = (value: string) => parseFloat(value) || 0
      const width = element.clientWidth - px(style.paddingLeft) - px(style.paddingRight)
      const height = element.clientHeight - px(style.paddingTop) - px(style.paddingBottom)
      const gap = px(style.columnGap)
      setBox((current) => (
        current && current.width === width && current.height === height && current.gap === gap
          ? current
          : { width, height, gap }
      ))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return box
}

/** Avatar on a participant tile: ~30% of the tile's short side, at least 56 and at most 128 px. */
export const VOICE_STAGE_AVATAR_MIN_PX = 56
export const VOICE_STAGE_AVATAR_MAX_PX = 128

export function voiceStageTileSizes(tileWidth: number, tileHeight: number): { avatar: number; name: number } {
  const shortSide = Math.min(tileWidth, tileHeight)
  const avatar = Math.round(Math.min(VOICE_STAGE_AVATAR_MAX_PX, Math.max(VOICE_STAGE_AVATAR_MIN_PX, shortSide * 0.3)))
  // The name grows with the avatar, from 14 px next to the smallest one to 18 px next to the largest.
  const growth = (avatar - VOICE_STAGE_AVATAR_MIN_PX) / (VOICE_STAGE_AVATAR_MAX_PX - VOICE_STAGE_AVATAR_MIN_PX)
  return { avatar, name: Math.round((14 + growth * 4) * 10) / 10 }
}

export type VoiceStageStatus = { label: 'Server deafened' | 'Server muted' | 'Deafened' | 'Muted'; kind: 'mute' | 'deafen' }

/**
 * The status line under a participant's name: what keeps them from talking or hearing, the
 * moderator's restriction first. Nothing for someone who can talk and hear.
 */
export function voiceStageStatus(control: {
  muted?: boolean
  deafened?: boolean
  serverMuted?: boolean
  serverDeafened?: boolean
} | null | undefined): VoiceStageStatus | null {
  if (control?.serverDeafened) return { label: 'Server deafened', kind: 'deafen' }
  if (control?.serverMuted) return { label: 'Server muted', kind: 'mute' }
  if (control?.deafened) return { label: 'Deafened', kind: 'deafen' }
  if (control?.muted) return { label: 'Muted', kind: 'mute' }
  return null
}
