'use client'

import {
  MAX_MANAGEMENT_IMAGES,
  MAX_MANAGEMENT_SOURCE_BYTES,
  ManagementInputError,
  type UploadInput,
} from '@heard/core'

/**
 * Loads `blob` and hands the decoded image to `encode`. The object URL stays alive
 * until encoding finishes. Revoking it earlier lets
 * some browsers drop the bitmap, so drawImage encodes a blank photo.
 */
async function withDecodedImage<T>(
  blob: Blob,
  encode: (img: HTMLImageElement) => Promise<T>,
): Promise<T> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('not an image'))
      img.src = url
    })
    if (typeof img.decode === 'function') await img.decode().catch(() => undefined)
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('not an image')
    return await encode(img)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function scale(
  img: HTMLImageElement,
  maxDim: number,
  type: string,
): Promise<{ blob: Blob; width: number; height: number }> {
  const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight))
  const width = Math.max(1, Math.round(img.naturalWidth * ratio))
  const height = Math.max(1, Math.round(img.naturalHeight * ratio))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('could not encode image')
  // JPEG has no alpha. Fill first so a transparent PNG does not become a black square.
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
  if (!blob || blob.size === 0) throw new Error('could not encode image')
  return { blob, width, height }
}

/**
 * Prepares a picked photo for upload: a main copy capped at 1600px and a
 * thumbnail capped at 1200px, both re-encoded on the device. PNGs stay PNG so
 * screenshots keep sharp text; other still photos become JPEG. GIFs keep their
 * original bytes so their frames and timing survive upload.
 */
export async function prepareImage(file: File): Promise<UploadInput> {
  // Detect the bytes too: pasted/downloaded GIFs sometimes have an empty MIME type.
  const signature = new TextDecoder().decode(await file.slice(0, 6).arrayBuffer())
  if (signature === 'GIF87a' || signature === 'GIF89a') {
    return withDecodedImage(file, async (img) => ({
      blob: file,
      mimetype: 'image/gif',
      width: img.naturalWidth,
      height: img.naturalHeight,
    }))
  }
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
  return withDecodedImage(file, async (img) => {
    const main = await scale(img, 1600, type)
    const thumb = await scale(img, 1200, type)
    return {
      blob: main.blob,
      mimetype: type,
      width: main.width,
      height: main.height,
      thumbnail: { blob: thumb.blob, mimetype: type, width: thumb.width, height: thumb.height },
    }
  })
}

/**
 * Prepares a profile photo: a square-ish copy capped at 512px, re-encoded on the
 * device as JPEG. Re-encoding bakes in the EXIF orientation, which the
 * homeserver's thumbnailer ignores; without this an iPhone photo shows rotated.
 */
export async function prepareAvatar(file: Blob): Promise<{ blob: Blob; mimetype: string }> {
  const blob = await withDecodedImage(
    file,
    async (img) => (await scale(img, 512, 'image/jpeg')).blob,
  )
  return { blob, mimetype: 'image/jpeg' }
}

export interface SquareCrop {
  /** Top-left corner and side of the square, in the image's own pixels. */
  x: number
  y: number
  side: number
}

/**
 * The square a group picture keeps: `zoom` 1 is the largest square that fits, higher zooms in.
 * The centre is clamped so the square never leaves the image.
 */
export function squareCrop(
  width: number,
  height: number,
  zoom: number,
  centreX = width / 2,
  centreY = height / 2,
): SquareCrop {
  const side = Math.min(width, height) / Math.min(4, Math.max(1, zoom))
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max)
  return {
    side,
    x: clamp(centreX - side / 2, width - side),
    y: clamp(centreY - side / 2, height - side),
  }
}

/** Crops a still photo to `crop` and re-encodes it as a 512px JPEG, as profile photos are. */
export async function prepareCroppedPicture(
  file: Blob,
  crop: SquareCrop,
): Promise<{ blob: Blob; mimetype: string }> {
  const blob = await withDecodedImage(file, async (img) => {
    const size = Math.max(1, Math.min(512, Math.round(crop.side)))
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('could not encode image')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, size, size)
    ctx.drawImage(img, crop.x, crop.y, crop.side, crop.side, 0, 0, size, size)
    const out = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    )
    if (!out || out.size === 0) throw new Error('could not encode image')
    return out
  })
  return { blob, mimetype: 'image/jpeg' }
}

/** Validate the whole selection before adding anything to the existing draft. */
export function managementImageSelectionError(files: File[], existingCount: number): string | null {
  if (existingCount + files.length > MAX_MANAGEMENT_IMAGES)
    return existingCount
      ? `Up to ${MAX_MANAGEMENT_IMAGES} images. ${existingCount} attached; choose ${Math.max(0, MAX_MANAGEMENT_IMAGES - existingCount)} more or remove one.`
      : `Choose up to ${MAX_MANAGEMENT_IMAGES} images.`
  for (const file of files) {
    const name = file.name || 'This file'
    if (!file.type.startsWith('image/')) return 'Images only. No documents, audio or video yet.'
    if (!file.size) return `${name} is empty. Choose another image.`
    if (file.size > MAX_MANAGEMENT_SOURCE_BYTES)
      return `${name} is larger than 24 MB. Choose a smaller image.`
  }
  return null
}
export async function prepareManagementImage(file: File): Promise<UploadInput> {
  try {
    return await prepareImage(file)
  } catch {
    throw new ManagementInputError(
      `${file.name || 'This image'} could not be opened. Try a PNG or JPEG copy, or choose another image.`,
    )
  }
}

// Fit four stills and their multipart envelope in one atomic request.
export function prepareReplyImage(file: File) {
  return withDecodedImage(file, async (img) => {
    for (const size of [1600, 1200, 800]) {
      const { blob } = await scale(img, size, 'image/jpeg')
      if (blob.size <= 950000) return blob
    }
    throw Error('Photo too large')
  })
}
