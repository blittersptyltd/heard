'use client'

import { useEffect, useState } from 'react'
import { downloadAttachment, type Attachment, type HeardClient } from '@heard/core'

const cache = new Map<string, string>()

/** Renders an attachment through the authenticated media API, decrypting on the device. */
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

  useEffect(() => {
    if (cache.has(key)) return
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
  }, [heard, source, key])

  if (!src) {
    return (
      <div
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
