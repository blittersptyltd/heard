import { describe, expect, it } from 'vitest'
import { constrainPhoto, FIT_PHOTO, zoomPhoto } from './photo-zoom'

describe('photo zoom geometry', () => {
  it('keeps the pixel under the pointer stationary', () => {
    const view = { scale: 2, x: -30, y: 50 }
    const point = { x: 100, y: -80 }
    const next = zoomPhoto(view, 3, point)
    expect((point.x - next.x) / next.scale).toBe((point.x - view.x) / view.scale)
    expect((point.y - next.y) / next.scale).toBe((point.y - view.y) / view.scale)
  })

  it('bounds dragging to the image edges and centers dimensions smaller than the viewport', () => {
    expect(
      constrainPhoto(
        { scale: 2, x: 900, y: -900 },
        { width: 400, height: 600 },
        { width: 1000, height: 800 },
      ),
    ).toEqual({ scale: 2, x: 0, y: -200 })
    expect(
      constrainPhoto(
        { scale: 1, x: 200, y: 300 },
        { width: 400, height: 600 },
        { width: 1000, height: 800 },
      ),
    ).toEqual(FIT_PHOTO)
  })

  it('limits zoom between fit and five times the fitted size', () => {
    expect(zoomPhoto(FIT_PHOTO, 10).scale).toBe(5)
    expect(zoomPhoto(FIT_PHOTO, 0.1).scale).toBe(1)
  })
})
