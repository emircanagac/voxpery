import { t } from '../i18n'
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

/**
 * The size of the `people` under the streams nobody here watches yet: a fifth of the stage, but no
 * smaller than in the strip, and above that small enough for all of them on one line, since the
 * next line has to be scrolled to.
 */
export function stagePersonTile(box: StageBox, mobile: boolean, people: number): { width: number; height: number } {
  const smallest = mobile ? THEATER_STRIP_TILE_MOBILE : THEATER_STRIP_TILE
  const fitsLine = people * (smallest.width + box.gap) - box.gap <= box.width
  const beside = Math.max(3, fitsLine ? people : 0)
  const height = Math.floor(Math.min(144, box.height / 5, (box.width - (beside - 1) * box.gap) / beside / STAGE_TILE_ASPECT))
  return height <= smallest.height ? smallest : { width: Math.floor(height * STAGE_TILE_ASPECT), height }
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
 * Picks the column count that gives the largest 16:9 tiles inside the stage. When even the best
 * fit is smaller than `minTileWidth`, tiles keep that width and the stage scrolls.
 */
export function fitStageGrid(
  count: number,
  box: StageBox,
  minTileWidth: number,
): StageGridFit | null {
  const aspect = STAGE_TILE_ASPECT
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

/** A person's tile on an upright phone is at most this much taller than wide. */
const PERSON_TILE_MAX_RATIO = 1.7
const PERSON_TILE_MIN_HEIGHT_PX = 96

/**
 * People on an upright phone: two columns that share the height, since a wide tile would waste
 * most of it. Null for one person and for a stage that is not upright.
 */
export function fitPeopleColumns(count: number, box: StageBox): StageGridFit | null {
  const { width, height, gap } = box
  if (count < 2 || width <= 0 || height <= width) return null
  const rows = Math.ceil(count / 2)
  const tileWidth = Math.floor((width - gap) / 2)
  const tileHeight = Math.floor((height - gap * (rows - 1)) / rows)
  return {
    columns: 2,
    tileWidth,
    tileHeight: Math.floor(Math.max(PERSON_TILE_MIN_HEIGHT_PX, Math.min(tileHeight, tileWidth * PERSON_TILE_MAX_RATIO))),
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
    // Two tracks per tile (.screen-share-stage--fitted), so the last row can be centered.
    gridTemplateColumns: `repeat(${fit.columns}, calc(${fit.tileWidth / 2}px - var(--stage-gap) / 2) calc(${fit.tileWidth / 2}px - var(--stage-gap) / 2))`,
    gridAutoRows: mobile ? `fit-content(${fit.tileHeight}px)` : `${fit.tileHeight}px`,
    justifyContent: 'center',
    alignContent: 'safe center',
  }
  if (mobile) (style as Record<string, string>)['--stage-row-min'] = `${fit.tileHeight}px`
  return style
}

/**
 * Centers a last row with fewer tiles than columns: the tile (in the order shown) that starts it,
 * and the grid track it starts on. Null when the last row is full.
 */
export function stageLastRowStart(count: number, columns: number): { index: number; track: number } | null {
  const rest = count % columns
  return rest === 0 ? null : { index: count - rest, track: columns - rest + 1 }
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

/** Avatar on a participant tile: ~55% of the tile's short side, at most 128 px. */
export const VOICE_STAGE_AVATAR_MAX_PX = 128
/** The name under the avatar, the gaps and the tile's edge. */
const TILE_NAME_PX = 36
/** More for the status line; avatar and name stay centered, so it counts above them too. */
const TILE_STATUS_PX = 24
/** In low tiles avatar and name sit a few pixels up, so that a status line would keep clear of the edge. */
const TILE_STATUS_ROOM_PX = 10
/** Tiles lower than this leave the status line out instead of shrinking the avatar for it. */
const TILE_STATUS_MIN_HEIGHT_PX = 112

/** `statusRoom` is for every tile, with or without a status, so that muting moves nothing. */
export function voiceStageTileSizes(tileWidth: number, tileHeight: number): { avatar: number; name: number; status: boolean; statusRoom: number } {
  const status = tileHeight >= TILE_STATUS_MIN_HEIGHT_PX
  const avatar = Math.round(Math.min(
    VOICE_STAGE_AVATAR_MAX_PX,
    Math.min(tileWidth, tileHeight) * 0.55,
    tileHeight - TILE_NAME_PX - (status ? TILE_STATUS_PX : 0),
  ))
  // The name grows with the avatar, from 14 px next to a 56 px one to 18 px next to the largest.
  const growth = Math.max(0, (avatar - 56) / (VOICE_STAGE_AVATAR_MAX_PX - 56))
  const statusRoom = status && avatar > tileHeight - TILE_NAME_PX - TILE_STATUS_PX - TILE_STATUS_ROOM_PX ? TILE_STATUS_ROOM_PX : 0
  return { avatar, name: Math.round((14 + growth * 4) * 10) / 10, status, statusRoom }
}

export type VoiceStageStatus = { label: string; kind: 'mute' | 'deafen' }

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
  if (control?.serverDeafened) return { label: t('Server deafened'), kind: 'deafen' }
  if (control?.serverMuted) return { label: t('Server muted'), kind: 'mute' }
  if (control?.deafened) return { label: t('Deafened'), kind: 'deafen' }
  if (control?.muted) return { label: t('Muted'), kind: 'mute' }
  return null
}
