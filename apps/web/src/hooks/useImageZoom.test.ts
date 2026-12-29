import { describe, expect, it } from 'vitest'
import { kept, zoomedAt } from './useImageZoom'

const stage = { width: 1000, height: 600 }
const picture = { width: 800, height: 600 }
const fitted = { scale: 1, x: 0, y: 0 }

describe('image zoom', () => {
  it('keeps the point under the pointer in its place', () => {
    const view = zoomedAt(fitted, 2, 200, 100, picture, stage)
    expect(view).toEqual({ scale: 2, x: -200, y: -100 })
    // The point of the picture that was at (200, 100) is still there.
    expect(200 * view.scale + view.x).toBe(200)
  })

  it('stays between the fitted size and five times that', () => {
    expect(zoomedAt({ scale: 2, x: 50, y: 0 }, 0.5, 0, 0, picture, stage)).toEqual(fitted)
    expect(zoomedAt(fitted, 40, 0, 0, picture, stage).scale).toBe(5)
  })

  it('does not let the picture be dragged out of view', () => {
    expect(kept({ scale: 2, x: 5000, y: -5000 }, picture, stage)).toEqual({ scale: 2, x: 300, y: -300 })
    expect(kept({ scale: 1.1, x: 40, y: 0 }, picture, stage).x).toBe(0)
  })
})
