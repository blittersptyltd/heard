import { expect, it } from 'vitest'
import { avatarCropPixels, createAvatarCrop } from '../src/avatar-crop.js'

it.each([
  [1080, 1440],
  [1440, 1080],
  [32, 32],
  [1, 1],
])('centres a square crop for %i × %i without upscaling', (width, height) => {
  const pixels = avatarCropPixels(createAvatarCrop(width, height), width, height)
  const side = Math.min(width, height)
  expect(pixels).toEqual({
    x: (width - side) / 2,
    y: (height - side) / 2,
    size: side,
    outputSize: Math.min(512, side),
  })
})
it('keeps zoomed edge crops within the display raster', () => {
  for (const horizontal of [0, 0.5, 1])
    for (const vertical of [0, 0.5, 1]) {
      const pixels = avatarCropPixels(
        createAvatarCrop(1080, 1440, 4, horizontal, vertical),
        1080,
        1440,
      )
      expect(pixels.x).toBeGreaterThanOrEqual(0)
      expect(pixels.y).toBeGreaterThanOrEqual(0)
      expect(pixels.x + pixels.size).toBeLessThanOrEqual(1080)
      expect(pixels.y + pixels.size).toBeLessThanOrEqual(1440)
      expect(pixels.outputSize).toBe(270)
    }
})
it('rejects invalid geometry rather than stretching or clipping an avatar', () => {
  expect(() => createAvatarCrop(0, 10)).toThrow()
  expect(() => createAvatarCrop(4001, 4000)).toThrow()
  expect(() => createAvatarCrop(100, 100, 0)).toThrow()
  expect(() => createAvatarCrop(100, 100, 1, -1)).toThrow()
  expect(() => avatarCropPixels({ x: 0.9, y: 0, width: 0.5, height: 0.5 }, 100, 100)).toThrow()
  expect(() => avatarCropPixels({ x: 0, y: 0, width: 1, height: 1 }, 100, 200)).toThrow('square')
})
