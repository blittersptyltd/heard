'use client'

import type { UploadInput } from '@heard/core'

async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('not an image'))
      img.src = url
    })
    return img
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
  canvas.getContext('2d')?.drawImage(img, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
  if (!blob) throw new Error('could not encode image')
  return { blob, width, height }
}

/**
 * Prepares a picked photo for upload: a main copy capped at 1600px and a
 * thumbnail capped at 400px, both re-encoded on the device. PNGs stay PNG so
 * screenshots keep sharp text; everything else becomes JPEG.
 */
export async function prepareImage(file: File): Promise<UploadInput> {
  const img = await loadImage(file)
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
  const main = await scale(img, 1600, type)
  const thumb = await scale(img, 400, type)
  return {
    blob: main.blob,
    mimetype: type,
    width: main.width,
    height: main.height,
    thumbnail: { blob: thumb.blob, mimetype: type, width: thumb.width, height: thumb.height },
  }
}

/**
 * Prepares a profile photo: a square-ish copy capped at 512px, re-encoded on the
 * device as JPEG. Re-encoding bakes in the EXIF orientation, which the
 * homeserver's thumbnailer ignores; without this an iPhone photo shows rotated.
 */
export async function prepareAvatar(file: Blob): Promise<{ blob: Blob; mimetype: string }> {
  const img = await loadImage(file)
  const { blob } = await scale(img, 512, 'image/jpeg')
  return { blob, mimetype: 'image/jpeg' }
}
