import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { cropAvatar, fitImageForWire, WIRE_IMAGE_MAX_BYTES } from '../src/wire-image.js'

const TINY_PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

describe('fitImageForWire', () => {
  it('leaves an image under the cap unchanged', () => {
    const fitted = fitImageForWire({
      bytes: TINY_PNG,
      mimetype: 'image/png',
      width: 1,
      height: 1,
    })
    expect(fitted.mimetype).toBe('image/png')
    expect(fitted.bytes.equals(TINY_PNG)).toBe(true)
    expect(WIRE_IMAGE_MAX_BYTES).toBe(1_500_000)
  })

  it('resizes a large png to a jpeg under the requested cap', () => {
    const png = new PNG({ width: 360, height: 240 })
    for (let i = 0; i < png.data.length; i += 4) {
      png.data[i] = i % 251
      png.data[i + 1] = (i * 3) % 251
      png.data[i + 2] = (i * 7) % 251
      png.data[i + 3] = 255
    }
    const bytes = PNG.sync.write(png)
    const cap = 60_000
    expect(bytes.length).toBeGreaterThan(cap)
    const fitted = fitImageForWire(
      { bytes, mimetype: 'image/png', width: png.width, height: png.height },
      { maxBytes: cap, maxEdge: 1600 },
    )
    expect(fitted.mimetype).toBe('image/jpeg')
    expect(fitted.bytes.length).toBeLessThanOrEqual(cap)
    expect(fitted.bytes.length).toBeLessThan(bytes.length)
    expect(fitted.width).toBeLessThanOrEqual(1600)
    expect(fitted.height).toBeLessThanOrEqual(1600)
    expect(fitted.bytes[0]).toBe(0xff)
    expect(fitted.bytes[1]).toBe(0xd8)
  })

  it('refuses a gif that is over the cap', () => {
    expect(() =>
      fitImageForWire({ bytes: Buffer.alloc(500, 1), mimetype: 'image/gif' }, { maxBytes: 100 }),
    ).toThrow(/gif, webp, and avif/)
  })
})

describe('avatar crop', () => {
  it('creates a square JPEG and validates crop coordinates', () => {
    const png = new PNG({ width: 4, height: 8 })
    png.data.fill(255)
    const image = { bytes: PNG.sync.write(png), mimetype: 'image/png', width: 4, height: 8 }
    const result = cropAvatar(image, { x: 0.5, y: 0.5, zoom: 1 })
    expect(result).toMatchObject({ mimetype: 'image/jpeg', width: 4, height: 4 })
    expect(() => cropAvatar(image, { x: 2, y: 0, zoom: 1 })).toThrow()
    expect(() => cropAvatar({ ...image, mimetype: 'image/webp' }, { x: 0, y: 0, zoom: 1 })).toThrow(
      'PNG or JPEG',
    )
  })
})
