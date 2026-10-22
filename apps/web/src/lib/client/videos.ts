'use client'

import {
  MAX_VIDEO_BYTES,
  MAX_VIDEO_DURATION_MS,
  UploadTooLargeError,
  type UploadInput,
} from '@heard/core'

export class VideoInputError extends Error {}

/** Some camera pickers omit MIME metadata; infer only recognised video extensions. */
export function videoMimeType(file: Pick<File, 'type' | 'name'>): string {
  const type = file.type.toLowerCase().split(';')[0]?.trim() ?? ''
  if (type && type !== 'application/octet-stream') return type
  const extension = file.name.split('.').pop()?.toLowerCase()
  return (
    (
      { mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm' } as Record<
        string,
        string
      >
    )[extension ?? ''] ?? type
  )
}

export function isVideoFile(file: Pick<File, 'type' | 'name'>): boolean {
  return videoMimeType(file).startsWith('video/')
}

/** Validate and create a poster locally, before any private bytes leave the device. */
export async function prepareVideo(file: File, serverLimit: number): Promise<UploadInput> {
  const limit = Math.min(serverLimit, MAX_VIDEO_BYTES)
  if (file.size > limit) throw new UploadTooLargeError(file.size, limit)
  const mimetype = videoMimeType(file)
  if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(mimetype))
    throw new VideoInputError('Choose an MP4, MOV or WebM video.')
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => finish(new VideoInputError('Could not read this video. Try an MP4 export.')),
        15_000,
      )
      function finish(error?: Error) {
        clearTimeout(timer)
        video.onloadeddata = null
        video.onerror = null
        if (error) reject(error)
        else resolve()
      }
      video.onloadeddata = () => finish()
      video.onerror = () =>
        finish(new VideoInputError('This browser cannot play that video. Try an MP4 export.'))
      video.src = url
    })
    const duration = Math.round(video.duration * 1000)
    if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_VIDEO_DURATION_MS)
      throw new VideoInputError('Choose a video up to 3 minutes long.')
    if (!video.videoWidth || !video.videoHeight)
      throw new VideoInputError('This file has no video picture.')
    const ratio = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(video.videoWidth * ratio))
    canvas.height = Math.max(1, Math.round(video.videoHeight * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new VideoInputError('Could not create a video preview.')
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const poster = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.8),
    )
    if (!poster) throw new VideoInputError('Could not create a video preview.')
    return {
      blob: file,
      mimetype,
      width: video.videoWidth,
      height: video.videoHeight,
      duration,
      thumbnail: {
        blob: poster,
        mimetype: 'image/jpeg',
        width: canvas.width,
        height: canvas.height,
      },
    }
  } finally {
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
