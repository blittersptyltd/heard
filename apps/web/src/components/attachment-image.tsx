'use client'

import { useEffect, useRef, useState } from 'react'
import { downloadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { scrollRoot } from '@/lib/client/feed-window'

const cache = new Map<string, string>()
/** Photos download (and decrypt) once they come this close to the screen, not before. */
export const PHOTO_PREFETCH = '800px'

/**
 * Renders an attachment through the authenticated media API, decrypting on the device. Offscreen
 * photos wait (a placeholder of the right shape holds their place) until they near the screen.
 */
export function AttachmentImage({
  heard,
  attachment,
  alt = '',
  className = '',
  fit = 'cover',
  fullResolution = false,
  backdrop = false,
}: {
  heard: HeardClient
  attachment: Attachment
  alt?: string
  className?: string
  /** `contain` fills a carousel frame without cropping. `cover` is a single photo. */
  fit?: 'cover' | 'contain'
  fullResolution?: boolean
  backdrop?: boolean
}) {
  const [loaded, setLoaded] = useState<Record<string, string>>({})
  const [full, setFull] = useState(false)
  const source = fullResolution || full || !attachment.thumbnail ? attachment : attachment.thumbnail
  const key = source.file?.url ?? source.url ?? ''
  const src = cache.get(key) ?? loaded[key] ?? null
  const placeholder = useRef<HTMLDivElement>(null)
  // The full-size viewer is already on screen; everything else waits until it is near.
  const [near, setNear] = useState(
    () => fullResolution || typeof IntersectionObserver === 'undefined',
  )
  useEffect(() => {
    const element = placeholder.current
    if (near || !element) return
    const target = element.closest('[data-carousel]') ?? element
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true)
      },
      { root: scrollRoot(target), rootMargin: PHOTO_PREFETCH },
    )
    // A carousel's later photos sit clipped beside the first, so watch the whole carousel: its
    // photos load together as it nears the screen and are ready when swiped to.
    observer.observe(target)
    return () => observer.disconnect()
  }, [near, src])

  useEffect(() => {
    if (cache.has(key) || !near) return
    let cancelled = false
    downloadAttachment(heard.matrix, source)
      .then((blob) => {
        if (cancelled) return
        const url = URL.createObjectURL(blob)
        cache.set(key, url)
        setLoaded((prev) => ({ ...prev, [key]: url }))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [heard, source, key, near])

  if (!src) {
    return (
      <div
        ref={placeholder}
        data-testid="attachment-loading"
        style={{
          aspectRatio:
            source.info.w && source.info.h ? `${source.info.w} / ${source.info.h}` : undefined,
        }}
        className={`animate-pulse bg-gray-100 dark:bg-gray-800 ${
          fit === 'contain' ? 'h-full w-full' : 'w-full rounded-lg'
        } ${className}`}
      />
    )
  }
  const image = (
    // eslint-disable-next-line @next/next/no-img-element -- object URL from decrypted bytes
    <img
      src={src}
      alt={alt}
      data-testid="attachment-image"
      decoding="async"
      onClick={() => setFull((v) => !v)}
      className={`cursor-zoom-in ${
        fit === 'contain' ? 'h-full w-full object-contain' : 'w-full rounded-lg object-cover'
      } ${className}`}
    />
  )
  if (!backdrop) return image
  return (
    <div className={`attachment-frame ${fit === 'contain' ? 'h-full' : ''}`}>
      <div
        aria-hidden="true"
        className="attachment-backdrop"
        style={{ backgroundImage: `url("${src}")` }}
      />
      {image}
    </div>
  )
}
