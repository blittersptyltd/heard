'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { downloadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { FEED_PREFETCH, scrollRoot } from '@/lib/client/feed-window'
import { needsOriginalImage } from '@/lib/client/image-resolution'
import { AttachmentGif } from './attachment-gif'

const cache = new Map<string, string>()
/** Feed cards coordinate their first photo; other consumers simply display decoded images. */
export const AttachmentReadyContext = createContext<((key: string) => void) | null>(null)
export function attachmentPreviewKey(attachment: Attachment): string {
  const source = attachment.thumbnail ?? attachment
  return source.file?.url ?? source.url ?? ''
}
export function isAttachmentPreviewCached(attachment: Attachment): boolean {
  return (
    cache.has(attachmentPreviewKey(attachment)) ||
    cache.has(attachment.file?.url ?? attachment.url ?? '')
  )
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
  gifControls = false,
}: {
  heard: HeardClient
  attachment: Attachment
  alt?: string
  className?: string
  /** `contain` fills a carousel frame without cropping. `cover` is a single photo. */
  fit?: 'cover' | 'contain'
  fullResolution?: boolean
  backdrop?: boolean
  /** Explicit playback in feeds/viewers; consumers inside links/buttons remain non-interactive. */
  gifControls?: boolean
}) {
  const onReady = useContext(AttachmentReadyContext)
  const [failed, setFailed] = useState<Record<string, boolean>>({})
  const [loaded, setLoaded] = useState<Record<string, string>>({})
  const [fullKey, setFullKey] = useState<string | null>(null)
  const [box, setBox] = useState({ width: 0, height: 0, dpr: 1 })
  const originalKey = attachment.file?.url ?? attachment.url ?? ''
  const previewKey = attachmentPreviewKey(attachment)
  const wantsOriginal =
    fullResolution ||
    fullKey === originalKey ||
    failed[previewKey] ||
    needsOriginalImage(attachment, box, fit)
  const source =
    !attachment.thumbnail || (wantsOriginal && !failed[originalKey])
      ? attachment
      : attachment.thumbnail
  const key = source.file?.url ?? source.url ?? ''
  // Keep an already decoded preview visible while its sharper replacement downloads.
  const src =
    cache.get(key) ??
    loaded[key] ??
    (key === originalKey ? (cache.get(previewKey) ?? loaded[previewKey]) : null) ??
    null
  const display = useRef<HTMLDivElement | HTMLImageElement>(null)
  const setDisplay = useCallback((element: HTMLDivElement | HTMLImageElement | null) => {
    display.current = element
  }, [])
  // The full-size viewer is already on screen; everything else waits until it is near.
  const [near, setNear] = useState(
    () => fullResolution || typeof IntersectionObserver === 'undefined',
  )
  useEffect(() => {
    const element = display.current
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
    if (src || failed[key]) {
      onReady?.(previewKey)
      return
    }
  }, [src, failed, key, previewKey, onReady])

  useEffect(() => {
    if (cache.has(key) || failed[key] || !near) return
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
        if (!cancelled) setFailed((previous) => ({ ...previous, [key]: true }))
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [heard, source, key, near, failed])

  useEffect(() => {
    const element = display.current
    if (!element) return
    const measure = () => {
      const { width, height } = element.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      setBox((previous) =>
        previous.width === width && previous.height === height && previous.dpr === dpr
          ? previous
          : { width, height, dpr },
      )
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [src, fit, originalKey])

  if (!src) {
    return (
      <div
        ref={setDisplay}
        data-testid={failed[key] ? 'attachment-unavailable' : 'attachment-loading'}
        role="img"
        aria-label={failed[key] ? 'Photo unavailable' : 'Loading photo'}
        aria-busy={!failed[key]}
        style={{
          aspectRatio:
            source.info.w && source.info.h ? `${source.info.w} / ${source.info.h}` : '4 / 3',
        }}
        className={`attachment-placeholder ${failed[key] ? 'grid place-items-center bg-gray-100 dark:bg-gray-800' : 'skeleton-block'} ${
          fit === 'contain' ? 'h-full w-full' : 'w-full rounded-lg'
        } ${className}`}
      >
        {failed[key] && <span className="text-sm text-muted-foreground">Photo unavailable</span>}
      </div>
    )
  }
  if (gifControls && attachment.info.mimetype === 'image/gif') {
    return (
      <AttachmentGif
        key={src}
        src={src}
        alt={alt}
        width={source.info.w}
        height={source.info.h}
        fit={fit}
        className={className}
        backdrop={backdrop}
        onElement={setDisplay}
      />
    )
  }
  const image = (
    // eslint-disable-next-line @next/next/no-img-element -- object URL from decrypted bytes
    <img
      ref={setDisplay}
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
      onClick={() => setFullKey((previous) => (previous === originalKey ? null : originalKey))}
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
