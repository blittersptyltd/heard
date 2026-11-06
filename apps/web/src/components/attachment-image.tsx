'use client'

import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { downloadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { FEED_PREFETCH, scrollRoot } from '@/lib/client/feed-window'

const cache = new Map<string, string>()
/** Feed cards coordinate their first photo; other consumers simply display decoded images. */
export const AttachmentReadyContext = createContext<((key: string) => void) | null>(null)
export function attachmentPreviewKey(attachment: Attachment): string {
  const source = attachment.thumbnail ?? attachment
  return source.file?.url ?? source.url ?? ''
}
export function isAttachmentPreviewCached(attachment: Attachment): boolean {
  return cache.has(attachmentPreviewKey(attachment))
}
/** Photos download (and decrypt) once they come this close to the screen, not before. */
export const PHOTO_PREFETCH = FEED_PREFETCH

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
  const onReady = useContext(AttachmentReadyContext)
  const [failed, setFailed] = useState<string | null>(null)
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
    if (src || failed === key) {
      onReady?.(key)
      return
    }
  }, [src, failed, key, onReady])

  useEffect(() => {
    if (cache.has(key) || !near) return
    let cancelled = false
    async function load() {
      let url: string | null = null
      try {
        const blob = await downloadAttachment(heard.matrix, source)
        if (cancelled) return
        url = URL.createObjectURL(blob)
        const image = new Image()
        image.src = url
        await image.decode()
        if (cancelled) {
          URL.revokeObjectURL(url)
          return
        }
        cache.set(key, url)
        setLoaded((prev) => ({ ...prev, [key]: url! }))
      } catch {
        if (url) URL.revokeObjectURL(url)
        if (!cancelled) setFailed(key)
      }
    }
    void load()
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
        className={`bg-gray-100 dark:bg-gray-800 ${
          fit === 'contain' ? 'h-full w-full' : 'w-full rounded-lg'
        } ${className}`}
      />
    )
  }
  const image = (
    // eslint-disable-next-line @next/next/no-img-element -- object URL from decrypted bytes
    <img
      key={src}
      src={src}
      alt={alt}
      width={source.info.w}
      height={source.info.h}
      style={
        fit === 'cover' && source.info.w && source.info.h
          ? { aspectRatio: `${source.info.w} / ${source.info.h}` }
          : undefined
      }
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
