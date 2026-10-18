'use client'

import { useState } from 'react'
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
        <img src={image} alt="" className="max-h-44 w-full object-cover" />
      ) : image ? (
        <AttachmentImage heard={heard} attachment={image} className="max-h-44" />
      ) : null}
      <div className="p-3">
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

/** No remote requests while reading. Older posts require a deliberate click. */
export function PostLinkPreview({
  heard,
  body,
  preview,
}: {
  heard: HeardClient
  body: string
  preview?: LinkPreview
}) {
  const url = firstPostLink(body)
  const [loaded, setLoaded] = useState<{ url: string; preview: FetchedPreview } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const visible = preview ?? (loaded && loaded.url === url ? loaded.preview : undefined)
  if (visible)
    return (
      <div className="m-3 shrink-0">
        <PreviewCard heard={heard} preview={visible} />
      </div>
    )
  if (!url) return null
  return (
    <div className="m-3 shrink-0 text-sm">
      <a className="block truncate underline" href={url} target="_blank" rel="noopener noreferrer">
        {new URL(url).hostname} ↗
      </a>
      <button
        type="button"
        className="mt-2 underline"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError(false)
          try {
            setLoaded({ url, preview: await fetchLinkPreview(heard, url) })
          } catch {
            setError(true)
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? 'Loading preview…' : 'Load preview'}
      </button>
      <p className="mt-1 text-xs text-gray-500">Shares this link with heard’s preview service.</p>
      {error && (
        <p role="status" className="mt-1 text-xs">
          Preview unavailable. You can still open the link.
        </p>
      )}
    </div>
  )
}
