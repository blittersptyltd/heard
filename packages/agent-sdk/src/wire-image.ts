import { decode, encode } from 'jpeg-js'
import { z } from 'zod'
import { PNG } from 'pngjs'
import type { PreparedImage } from './media.js'

/** Longest edge after post_as_me shrinks a large JPEG or PNG. Same cap as the web composer. */
export const WIRE_IMAGE_MAX_EDGE = 1600

/**
 * Largest image body sent in one post_as_me JSON image.
 * Carousel edits share a smaller per-request budget to allow for base64 expansion.
 * Larger JPEG and PNG files are resized. GIF, WebP, and AVIF are not recompressed.
 */
export const WIRE_IMAGE_MAX_BYTES = 1_500_000

interface Raster {
  data: Uint8Array
  width: number
  height: number
}

const QUALITIES = [82, 70, 58, 46]

/**
 * Shrinks a JPEG or PNG that would make the post_as_me JSON body too large.
 * Images already under the cap are returned unchanged.
 */
export function fitImageForWire(
  image: PreparedImage,
  options?: { maxBytes?: number; maxEdge?: number },
): PreparedImage {
  const maxBytes = options?.maxBytes ?? WIRE_IMAGE_MAX_BYTES
  const maxEdge = options?.maxEdge ?? WIRE_IMAGE_MAX_EDGE
  if (image.bytes.length <= maxBytes) return image
  if (image.mimetype !== 'image/jpeg' && image.mimetype !== 'image/png') {
    throw new Error(
      `heard: image is ${image.bytes.length} bytes. gif, webp, and avif must be at most ${maxBytes} bytes. jpeg and png are resized automatically.`,
    )
  }
  const decoded = decodeRaster(image)
  let edge = Math.min(maxEdge, Math.max(decoded.width, decoded.height))
  for (let round = 0; round < 6; round++) {
    const scaled = scaleRgba(decoded, edge)
    const flat = flattenOnWhite(scaled.data)
    for (const quality of QUALITIES) {
      const encoded = encode({ data: flat, width: scaled.width, height: scaled.height }, quality)
      const bytes = Buffer.from(encoded.data)
      if (bytes.length <= maxBytes) {
        return { bytes, mimetype: 'image/jpeg', width: scaled.width, height: scaled.height }
      }
    }
    if (edge <= 480) break
    edge = Math.max(320, Math.round(edge * 0.72))
  }
  throw new Error(
    `heard: image is still too large after resizing. The limit for one image on this post is ${maxBytes} bytes.`,
  )
}

function decodeRaster(image: PreparedImage): Raster {
  try {
    if (image.mimetype === 'image/png') {
      const png = PNG.sync.read(image.bytes)
      if (!png.width || !png.height || !png.data) throw new Error('empty png')
      return { data: png.data, width: png.width, height: png.height }
    }
    const decoded = decode(image.bytes, {
      useTArray: true,
      formatAsRGBA: true,
      maxResolutionInMP: 24,
      maxMemoryUsageInMB: 512,
    })
    if (!decoded.width || !decoded.height) throw new Error('empty jpeg')
    return { data: decoded.data, width: decoded.width, height: decoded.height }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'decode failed'
    throw new Error(`heard: could not resize this image (${detail})`)
  }
}

function scaleRgba(raster: Raster, maxEdge: number): Raster {
  const scale = Math.min(1, maxEdge / Math.max(raster.width, raster.height))
  const width = Math.max(1, Math.round(raster.width * scale))
  const height = Math.max(1, Math.round(raster.height * scale))
  if (width === raster.width && height === raster.height) return raster
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(raster.height - 1, Math.floor(((y + 0.5) * raster.height) / height))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(raster.width - 1, Math.floor(((x + 0.5) * raster.width) / width))
      const si = (sy * raster.width + sx) * 4
      const di = (y * width + x) * 4
      data[di] = raster.data[si] ?? 0
      data[di + 1] = raster.data[si + 1] ?? 0
      data[di + 2] = raster.data[si + 2] ?? 0
      data[di + 3] = raster.data[si + 3] ?? 255
    }
  }
  return { data, width, height }
}

function flattenOnWhite(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i += 4) {
    const alpha = (data[i + 3] ?? 255) / 255
    out[i] = Math.round((data[i] ?? 0) * alpha + 255 * (1 - alpha))
    out[i + 1] = Math.round((data[i + 1] ?? 0) * alpha + 255 * (1 - alpha))
    out[i + 2] = Math.round((data[i + 2] ?? 0) * alpha + 255 * (1 - alpha))
    out[i + 3] = 255
  }
  return out
}

/** Crop a square from a local decoded image, with optional normalized focal position. */
export function cropAvatar(
  image: PreparedImage,
  crop: { x: number; y: number; zoom: number },
): PreparedImage {
  const { x, y, zoom } = z
    .object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      zoom: z.number().min(1).max(8),
    })
    .parse(crop)
  if (!['image/png', 'image/jpeg'].includes(image.mimetype))
    throw new Error('Square cropping requires a PNG or JPEG avatar.')
  if ((image.width ?? 0) * (image.height ?? 0) > 24_000_000)
    throw new Error('Avatar is too large to crop. Use an image under 24 megapixels.')
  const raster = decodeRaster(image)
  const side = Math.max(1, Math.floor(Math.min(raster.width, raster.height) / zoom))
  const left = Math.round((raster.width - side) * x)
  const top = Math.round((raster.height - side) * y)
  const data = new Uint8Array(side * side * 4)
  for (let row = 0; row < side; row++) {
    const start = ((top + row) * raster.width + left) * 4
    data.set(raster.data.subarray(start, start + side * 4), row * side * 4)
  }
  const scaled = scaleRgba({ data, width: side, height: side }, 1024)
  const bytes = Buffer.from(encode({ ...scaled, data: flattenOnWhite(scaled.data) }, 90).data)
  return { bytes, mimetype: 'image/jpeg', width: scaled.width, height: scaled.height }
}
