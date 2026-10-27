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

/** Prefer a compositor frame after seeking, but don't require a callback from a hidden decoder.
 * `seeked` plus current-frame data and two paints is the bounded fallback.
 * Event APIs need a Promise bridge.
 */
function waitForVideo(
  video: HTMLVideoElement,
  event: 'loadedmetadata' | 'seeked',
  action: () => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let frame: number | undefined
    let animation: number | undefined
    let fallback: ReturnType<typeof setTimeout> | undefined
    let eventReady = false
    let frameReady = event !== 'seeked'
    function cleanup() {
      video.removeEventListener(event, ready)
      video.removeEventListener('error', failed)
      signal.removeEventListener('abort', aborted)
      if (frame !== undefined) video.cancelVideoFrameCallback(frame)
      if (animation !== undefined) cancelAnimationFrame(animation)
      clearTimeout(fallback)
    }
    function finish(error?: unknown) {
      cleanup()
      if (error) reject(error)
      else resolve()
    }
    function check() {
      if (eventReady && frameReady) finish()
    }
    function ready() {
      eventReady = true
      if (event === 'seeked' && !frameReady) {
        // Some mobile engines expose rVFC but suppress it for paused/hidden videos.
        // Wait for drawable data, not for an optional compositor notification forever.
        fallback = setTimeout(
          paint,
          typeof video.requestVideoFrameCallback === 'function' ? 250 : 0,
        )
      }
      check()
    }
    function paint() {
      animation = requestAnimationFrame(() => {
        if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          paint()
          return
        }
        animation = requestAnimationFrame(() => {
          frameReady = true
          check()
        })
      })
    }
    function failed() {
      finish(new VideoInputError('This browser cannot play that video. Try an MP4 export.'))
    }
    function aborted() {
      finish(signal.reason)
    }
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    video.addEventListener(event, ready)
    video.addEventListener('error', failed)
    signal.addEventListener('abort', aborted, { once: true })
    if (event === 'seeked' && video.requestVideoFrameCallback) {
      frame = video.requestVideoFrameCallback(() => {
        frameReady = true
        check()
      })
    }
    try {
      action()
    } catch (error) {
      finish(error)
    }
  })
}

/** Generate a small still from local bytes only; never upload or persist decrypted previews. */
export async function createVideoPoster(
  blob: Blob,
  options: { signal?: AbortSignal; maxDuration?: number } = {},
) {
  const video = document.createElement('video')
  const url = URL.createObjectURL(blob)
  const controller = new AbortController()
  const abort = () => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()
  const timer = setTimeout(
    () => controller.abort(new VideoInputError('Could not read this video. Try an MP4 export.')),
    15_000,
  )
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.setAttribute('aria-hidden', 'true')
  video.tabIndex = -1
  // WebKit can report decoded frames for a detached video yet paint black to canvas.
  // Keep a non-interactive decoder in the document until the still has been captured.
  video.style.cssText =
    'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'
  try {
    document.body.append(video)
    await waitForVideo(
      video,
      'loadedmetadata',
      () => {
        video.src = url
      },
      controller.signal,
    )
    const duration = Math.round(video.duration * 1000)
    if (!Number.isFinite(duration) || duration <= 0 || duration > (options.maxDuration ?? Infinity))
      throw new VideoInputError('Choose a video up to 3 minutes long.')
    if (!video.videoWidth || !video.videoHeight)
      throw new VideoInputError('This file has no video picture.')
    const ratio = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(video.videoWidth * ratio))
    canvas.height = Math.max(1, Math.round(video.videoHeight * ratio))
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new VideoInputError('Could not create a video preview.')
    // Avoid black lead-ins. Bounded sampling also keeps genuinely dark videos inexpensive.
    let best: ImageData | undefined
    let brightness = -1
    for (const time of new Set([
      Math.min(1, video.duration / 4),
      video.duration / 2,
      video.duration * 0.75,
    ])) {
      await waitForVideo(
        video,
        'seeked',
        () => {
          video.currentTime = time
        },
        controller.signal,
      )
      context.drawImage(video, 0, 0, canvas.width, canvas.height)
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
      let sum = 0
      for (let i = 0; i < pixels.data.length; i += 4) {
        sum += Math.max(pixels.data[i]!, pixels.data[i + 1]!, pixels.data[i + 2]!)
      }
      const value = sum / (canvas.width * canvas.height)
      if (value > brightness) {
        brightness = value
        best = pixels
      }
      if (value > 12) break
    }
    if (best) context.putImageData(best, 0, 0)
    const poster = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.8),
    )
    controller.signal.throwIfAborted()
    if (!poster) throw new VideoInputError('Could not create a video preview.')
    return {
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
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
    video.pause()
    video.removeAttribute('src')
    video.load()
    video.remove()
    URL.revokeObjectURL(url)
  }
}

/** Validate and create a poster locally, before any private bytes leave the device. */
export async function prepareVideo(file: File, serverLimit: number): Promise<UploadInput> {
  const limit = Math.min(serverLimit, MAX_VIDEO_BYTES)
  if (file.size > limit) throw new UploadTooLargeError(file.size, limit)
  const mimetype = videoMimeType(file)
  if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(mimetype))
    throw new VideoInputError('Choose an MP4, MOV or WebM video.')
  // Camera pickers sometimes omit type. Give the decoder the same MIME used for upload.
  const blob = file.type === mimetype ? file : file.slice(0, file.size, mimetype)
  const preview = await createVideoPoster(blob, { maxDuration: MAX_VIDEO_DURATION_MS })
  return { blob, mimetype, ...preview }
}
