'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { firstPostLink, type HeardClient, type LinkPreview } from '@heard/core'
import { AttachmentImage } from './attachment-image'

const RESPONSE = z.object({
  url: z
    .string()
    .url()
    .max(2048)
    .refine((url) => /^https?:\/\//i.test(url)),
  title: z.string().max(300),
  description: z.string().max(600),
  image: z
    .string()
    .max(3_000_000)
    .regex(/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/)
    .optional(),
})
export type FetchedPreview = z.infer<typeof RESPONSE>

export async function fetchLinkPreview(heard: HeardClient, url: string): Promise<FetchedPreview> {
  const response = await fetch('/api/link-preview', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${heard.matrix.getAccessToken()}`,
    },
    body: JSON.stringify({ url }),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('preview_unavailable')
  return RESPONSE.parse(await response.json())
}

export function PreviewCard({
  heard,
  preview,
}: {
  heard: HeardClient
  preview: LinkPreview | FetchedPreview
}) {
  const image = preview.image
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      className="link-preview block overflow-hidden rounded-lg border border-gray-200 text-left dark:border-gray-700"
      data-testid="link-preview"
    >
      {typeof image === 'string' ? (
        // eslint-disable-next-line @next/next/no-img-element -- server-fetched, bounded raster data, never an external image URL
        <img src={image} alt="" className="preview-image" />
      ) : image ? (
        <AttachmentImage heard={heard} attachment={image} className="preview-image" />
      ) : null}
      <div className="preview-caption">
        <span className="block truncate text-xs text-gray-500">
          {new URL(preview.url).hostname}
        </span>
        <strong className="mt-1 block line-clamp-2 text-base">{preview.title}</strong>
        {preview.description && (
          <span className="mt-1 block line-clamp-2 text-sm opacity-75">{preview.description}</span>
        )}
      </div>
    </a>
  )
}

// Share a request between cards and focus panels, without retaining data across sessions.
const readerPreviews = new WeakMap<HeardClient, Map<string, Promise<FetchedPreview | null>>>()
async function readerPreview(heard: HeardClient, url: string) {
  let cache = readerPreviews.get(heard)
  if (!cache) {
    cache = new Map()
    readerPreviews.set(heard, cache)
  }
  let pending = cache.get(url)
  if (!pending) {
    pending = (async () => {
      try {
        return await fetchLinkPreview(heard, url)
      } catch {
        return null
      }
    })()
    if (cache.size >= 100) cache.delete(cache.keys().next().value!)
    cache.set(url, pending)
  }
  return pending
}

/** Fetch only the linked public page, and only when its card is visible. */
export function PostLinkPreview({
  heard,
  body,
  preview,
  children,
}: {
  heard: HeardClient
  body: string
  preview?: LinkPreview
  children?: (text: string) => ReactNode
}) {
  const url = firstPostLink(body)
  const container = useRef<HTMLDivElement>(null)
  const [loaded, setLoaded] = useState<{ url: string; preview: FetchedPreview | null } | null>(null)
  useEffect(() => {
    if (preview || !url || !container.current) return
    let cancelled = false
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      void (async () => {
        const data = await readerPreview(heard, url)
        if (!cancelled) setLoaded({ url, preview: data })
      })()
    })
    observer.observe(container.current)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [heard, url, preview])
  const visible = preview ?? (loaded && loaded.url === url ? loaded.preview : undefined)
  const displayBody =
    visible && url
      ? body
          .replace(url, '')
          .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n')
          .trim()
      : body
  return (
    <>
      {children?.(displayBody)}
      {(url || preview) && (
        <div ref={container} className="post-link-preview">
          {visible ? (
            <PreviewCard heard={heard} preview={visible} />
          ) : url ? (
            <a
              className="block truncate text-sm underline"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {new URL(url).hostname} ↗
            </a>
          ) : null}
        </div>
      )}
    </>
  )
}
