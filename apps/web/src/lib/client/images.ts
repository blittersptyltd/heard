'use client'

import type { UploadInput } from '@heard/core'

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
  ctx.drawImage(img, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
  if (!blob || blob.size === 0) throw new Error('could not encode image')
  return { blob, width, height }
}

/**
 * Prepares a picked photo for upload: a main copy capped at 1600px and a
 * thumbnail capped at 400px, both re-encoded on the device. PNGs stay PNG so
 * screenshots keep sharp text; everything else becomes JPEG.
 */
export async function prepareImage(file: File): Promise<UploadInput> {
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
  return withDecodedImage(file, async (img) => {
    const main = await scale(img, 1600, type)
    const thumb = await scale(img, 400, type)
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
