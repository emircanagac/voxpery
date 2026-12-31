import { describe, expect, it } from 'vitest'
import { FIRST_PICTURE_TIMEOUT_MS, fitPeopleColumns, fitStageGrid, stageGridStyle, stageLastRowStart, stagePersonTile, streamFrameAspect, streamPictureMissing, stripVisibleCount, voiceStageStatus, voiceStageTileSizes } from './voiceStageLayout'

describe('fitStageGrid', () => {
  it('keeps two tiles at 16:9 instead of stretching them to the stage height', () => {
    expect(fitStageGrid(2, { width: 1400, height: 692, gap: 12 }, 180)).toEqual({ columns: 2, tileWidth: 694, tileHeight: 390 })
    expect(fitStageGrid(2, { width: 850, height: 692, gap: 12 }, 180)?.columns).toBe(1)
  })

  it('stacks tiles on a portrait phone stage', () => {
    expect(fitStageGrid(2, { width: 343, height: 600, gap: 8 }, 140)).toEqual({ columns: 1, tileWidth: 343, tileHeight: 192 })
  })

  it('fits a single focused stream to the largest 16:9 box', () => {
    expect(fitStageGrid(1, { width: 1200, height: 600, gap: 12 }, 180)).toEqual({ columns: 1, tileWidth: 1066, tileHeight: 600 })
    expect(fitStageGrid(1, { width: 800, height: 900, gap: 12 }, 180)).toEqual({ columns: 1, tileWidth: 800, tileHeight: 450 })
  })

  it('chooses the grid with the largest tiles', () => {
    expect(fitStageGrid(4, { width: 1200, height: 700, gap: 12 }, 180)?.columns).toBe(2)
    expect(fitStageGrid(6, { width: 1600, height: 700, gap: 12 }, 180)?.columns).toBe(3)
  })

  it('scrolls instead of shrinking tiles below the minimum width', () => {
    expect(fitStageGrid(12, { width: 400, height: 300, gap: 8 }, 140)).toEqual({ columns: 2, tileWidth: 196, tileHeight: 110 })
  })

  it('returns no layout before the stage is measured', () => {
    expect(fitStageGrid(3, { width: 0, height: 0, gap: 12 }, 180)).toBeNull()
    expect(fitStageGrid(0, { width: 800, height: 600, gap: 12 }, 180)).toBeNull()
  })
})

describe('stripVisibleCount', () => {
  it('shows every strip tile that fits and keeps one slot for "+N" otherwise', () => {
    // 804px holds four 160px tiles with 12px gaps.
    expect(stripVisibleCount(3, 804, 160, 12)).toBe(3)
    expect(stripVisibleCount(4, 804, 160, 12)).toBe(4)
    expect(stripVisibleCount(5, 804, 160, 12)).toBe(3)
    expect(stripVisibleCount(30, 804, 160, 12)).toBe(3)
    // Too narrow for even one tile: only the "+N" tile is shown.
    expect(stripVisibleCount(3, 100, 160, 12)).toBe(0)
    expect(stripVisibleCount(0, 804, 160, 12)).toBe(0)
  })
})

describe('stageGridStyle', () => {
  const fit = { columns: 2, tileWidth: 320, tileHeight: 180 }

  it('keeps desktop rows at the fitted tile height', () => {
    expect(stageGridStyle(fit, false)).toEqual({
      gridTemplateColumns: 'repeat(2, calc(160px - var(--stage-gap) / 2) calc(160px - var(--stage-gap) / 2))',
      gridAutoRows: '180px',
      justifyContent: 'center',
      alignContent: 'safe center',
    })
  })

  it('lets a phone row grow past the tile height for content that needs it', () => {
    expect(stageGridStyle(fit, true)).toMatchObject({
      gridTemplateColumns: 'repeat(2, calc(160px - var(--stage-gap) / 2) calc(160px - var(--stage-gap) / 2))',
      gridAutoRows: 'fit-content(180px)',
      '--stage-row-min': '180px',
    })
  })
})

describe('stagePersonTile', () => {
  it('leaves the streams most of the stage and keeps three people beside each other', () => {
    expect(stagePersonTile({ width: 760, height: 590, gap: 12 }, false, 3)).toEqual({ width: 209, height: 118 })
    expect(stagePersonTile({ width: 1600, height: 1200, gap: 12 }, false, 5)).toEqual({ width: 256, height: 144 })
    expect(stagePersonTile({ width: 330, height: 650, gap: 12 }, true, 4)).toEqual({ width: 120, height: 68 })
  })

  it('makes room for everyone on one line where that is possible', () => {
    expect(stagePersonTile({ width: 940, height: 620, gap: 14 }, false, 5)).toEqual({ width: 176, height: 99 })
    // Seven would not fit even at the smallest size, so the tiles stay large and wrap.
    expect(stagePersonTile({ width: 940, height: 620, gap: 14 }, false, 7)).toEqual({ width: 220, height: 124 })
  })
})

describe('stageLastRowStart', () => {
  it('centers the tiles left over in the last row', () => {
    // Two tracks per tile: one tile under three starts on the third of six tracks.
    expect(stageLastRowStart(10, 3)).toEqual({ index: 9, track: 3 })
    expect(stageLastRowStart(5, 3)).toEqual({ index: 3, track: 2 })
    expect(stageLastRowStart(3, 2)).toEqual({ index: 2, track: 2 })
  })

  it('leaves full rows alone', () => {
    expect(stageLastRowStart(1, 1)).toBeNull()
    expect(stageLastRowStart(6, 3)).toBeNull()
  })
})

describe('streamFrameAspect', () => {
  it('reads the shape of a real frame', () => {
    expect(streamFrameAspect(1920, 1080)).toBe(1.778)
    expect(streamFrameAspect(1280, 1024)).toBe(1.25)
  })

  it('ignores the placeholder frames of a minimized window, so the tile keeps its shape', () => {
    expect(streamFrameAspect(1, 1)).toBeNull()
    expect(streamFrameAspect(2, 2)).toBeNull()
    expect(streamFrameAspect(0, 0)).toBeNull()
    expect(streamFrameAspect(1920, 8)).toBeNull()
  })
})

describe('streamPictureMissing', () => {
  const base = { startedAt: 0, frameWidth: 0, frameHeight: 0, sawPicture: false }

  it('waits for the first picture before telling anyone', () => {
    expect(streamPictureMissing({ ...base, now: FIRST_PICTURE_TIMEOUT_MS - 1 })).toBe(false)
    expect(streamPictureMissing({ ...base, now: FIRST_PICTURE_TIMEOUT_MS })).toBe(true)
  })

  it('reports a placeholder frame at once', () => {
    expect(streamPictureMissing({ ...base, now: 10, frameWidth: 1, frameHeight: 1 })).toBe(true)
  })

  it('does not report a still window that showed a picture', () => {
    expect(streamPictureMissing({ ...base, now: 60_000, frameWidth: 1920, frameHeight: 1080, sawPicture: true })).toBe(false)
  })

  it('reports a window minimized after it showed a picture once its frames turn into placeholders', () => {
    expect(streamPictureMissing({ ...base, now: 60_000, frameWidth: 1, frameHeight: 1, sawPicture: true })).toBe(true)
  })
})

describe('voiceStageTileSizes', () => {
  it('grows the avatar with the tile: 55% of the short side, up to 128 px', () => {
    expect(voiceStageTileSizes(231, 130)).toEqual({ avatar: 70, name: 14.8, status: true, statusRoom: 10 })
    // Four people on a 1366 px desktop stage get tiles of about 600 x 338.
    expect(voiceStageTileSizes(600, 338)).toEqual({ avatar: 128, name: 18, status: true, statusRoom: 0 })
    expect(voiceStageTileSizes(1600, 900)).toEqual({ avatar: 128, name: 18, status: true, statusRoom: 0 })
  })

  it('keeps the avatar, name and status line inside low tiles', () => {
    expect(voiceStageTileSizes(200, 112)).toEqual({ avatar: 52, name: 14, status: true, statusRoom: 10 })
    expect(voiceStageTileSizes(180, 101)).toEqual({ avatar: 56, name: 14, status: false, statusRoom: 0 })
    expect(voiceStageTileSizes(140, 78)).toEqual({ avatar: 42, name: 14, status: false, statusRoom: 0 })
  })
})

describe('voiceStageStatus', () => {
  it('shows nothing for someone who can talk and hear', () => {
    expect(voiceStageStatus(undefined)).toBeNull()
    expect(voiceStageStatus({ muted: false, deafened: false })).toBeNull()
  })

  it('names what keeps a participant from talking or hearing, the moderator first', () => {
    expect(voiceStageStatus({ muted: true })).toEqual({ label: 'Muted', kind: 'mute' })
    expect(voiceStageStatus({ muted: true, deafened: true })).toEqual({ label: 'Deafened', kind: 'deafen' })
    expect(voiceStageStatus({ muted: true, serverMuted: true })).toEqual({ label: 'Server muted', kind: 'mute' })
    expect(voiceStageStatus({ serverMuted: true, serverDeafened: true })).toEqual({ label: 'Server deafened', kind: 'deafen' })
  })
})

describe('fitPeopleColumns', () => {
  const phone = { width: 336, height: 530, gap: 8 }

  it('puts people on an upright phone in two columns that share the height', () => {
    expect(fitPeopleColumns(4, phone)).toEqual({ columns: 2, tileWidth: 164, tileHeight: 261 })
    expect(fitPeopleColumns(5, phone)).toEqual({ columns: 2, tileWidth: 164, tileHeight: 171 })
    expect(fitPeopleColumns(10, phone)).toEqual({ columns: 2, tileWidth: 164, tileHeight: 99 })
  })

  it('keeps tiles in proportion, and large enough to read when they scroll', () => {
    expect(fitPeopleColumns(2, phone)?.tileHeight).toBe(278)
    expect(fitPeopleColumns(20, phone)?.tileHeight).toBe(96)
  })

  it('leaves one person and a phone on its side to the wide tiles', () => {
    expect(fitPeopleColumns(1, phone)).toBeNull()
    expect(fitPeopleColumns(4, { width: 700, height: 200, gap: 8 })).toBeNull()
  })
})
