'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import {
  firstPostLink,
  linkSegments,
  uploadAttachment,
  type HeardClient,
  type LinkPreview,
} from '@heard/core'
import { prepareImage } from '@/lib/client/images'
import { AttachmentImage } from './attachment-image'

type Room = Parameters<typeof uploadAttachment>[1]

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
  variant = 'post',
}: {
  heard: HeardClient
  preview: LinkPreview | FetchedPreview
  /** `compact` sizes the card for chat bubbles and comments; `composer` is one short row. */
  variant?: 'post' | 'compact' | 'composer'
}) {
  const image = preview.image
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
      className={`link-preview block overflow-hidden rounded-lg border border-gray-200 text-left dark:border-gray-700 ${
        variant === 'post' ? '' : `link-preview-compact link-preview-${variant}`
      }`}
      data-testid="link-preview"
    >
      {typeof image === 'string' ? (
        // eslint-disable-next-line @next/next/no-img-element -- server-fetched, bounded raster data, never an external image URL
        <img src={image} alt="" className="preview-image" />
      ) : image ? (
        <AttachmentImage heard={heard} attachment={image} className="preview-image" />
      ) : null}
      <div className="preview-caption">
        <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
          {new URL(preview.url).hostname}
        </span>
        <strong
          className={`mt-1 block text-base ${variant === 'composer' ? 'truncate' : 'line-clamp-2'}`}
        >
          {preview.title}
        </strong>
        {preview.description && variant !== 'composer' && (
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

export type PreviewData = FetchedPreview | LinkPreview

export interface LinkPreviewDraft {
  /** First explicit link in the draft text. */
  link: string | undefined
  /** Ready preview for `link`, unless dismissed. */
  preview: PreviewData | null
  loading: boolean
  failed: boolean
  dismissed: boolean
  dismiss: () => void
}

interface DraftState {
  link: string | undefined
  preview: { url: string; data: PreviewData } | null
  dismissed: string | null
  failed: string | null
}

/**
 * Sender-side preview for a composer: fetch the first link through heard's guarded endpoint
 * after typing pauses. Changing the link resets a dismissal or failure for the old one.
 */
export function useLinkPreviewDraft(
  heard: HeardClient,
  text: string,
  initial?: { url: string; data: PreviewData },
  fetcher: (heard: HeardClient, url: string) => Promise<FetchedPreview> = fetchLinkPreview,
): LinkPreviewDraft {
  const link = firstPostLink(text)
  const [state, setState] = useState<DraftState>(() => ({
    link,
    preview: initial ?? null,
    dismissed: null,
    failed: null,
  }))
  let current = state
  if (state.link !== link) {
    current = { link, preview: null, dismissed: null, failed: null }
    setState(current)
  }
  const preview = current.preview && current.preview.url === link ? current.preview.data : null
  const dismissed = !!link && current.dismissed === link
  const failed = !!link && current.failed === link
  const loading = !!link && !preview && !dismissed && !failed
  useEffect(() => {
    if (!loading || !link) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const data = await fetcher(heard, link)
        if (!cancelled)
          setState((s) => (s.link === link ? { ...s, preview: { url: link, data } } : s))
      } catch {
        if (!cancelled) setState((s) => (s.link === link ? { ...s, failed: link } : s))
      }
    }, 600)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [heard, link, loading, fetcher])
  return {
    link,
    preview: dismissed ? null : preview,
    loading,
    failed,
    dismissed,
    dismiss: () => setState((s) => ({ ...s, preview: null, dismissed: s.link ?? null })),
  }
}

/**
 * Turn a fetched preview into event content. The thumbnail is uploaded like any attachment,
 * so it is encrypted in encrypted rooms; if that fails the card keeps its text.
 */
export async function attachLinkPreview(
  heard: HeardClient,
  room: Room,
  data: PreviewData,
  url: string = data.url,
): Promise<LinkPreview> {
  const { image, ...metadata } = data
  const preview: LinkPreview = { ...metadata, url }
  if (image && typeof image !== 'string') return { ...preview, image }
  if (typeof image === 'string') {
    try {
      const blob = await (await fetch(image)).blob()
      preview.image = await uploadAttachment(
        heard.matrix,
        room,
        await prepareImage(new File([blob], 'preview', { type: blob.type })),
      )
    } catch {
      /* A thumbnail is optional; never block the message on it. */
    }
  }
  return preview
}

/** Composer row: the card that will be sent, with a 44px dismiss control. */
export function ComposerLinkPreview({
  heard,
  draft,
  disabled = false,
}: {
  heard: HeardClient
  draft: Pick<LinkPreviewDraft, 'link' | 'preview' | 'loading' | 'failed' | 'dismiss'>
  disabled?: boolean
}) {
  if (!draft.link) return null
  if (draft.preview)
    return (
      <div className="composer-link-preview" data-testid="composer-link-preview">
        <div className="min-w-0 flex-1">
          <PreviewCard heard={heard} preview={draft.preview} variant="composer" />
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={draft.dismiss}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 dark:hover:bg-gray-800"
        >
          <span aria-hidden="true">×</span>
          <span className="sr-only">Remove preview</span>
        </button>
      </div>
    )
  if (draft.loading)
    return (
      <p
        role="status"
        className="composer-link-preview-status text-gray-600 dark:text-gray-400"
        data-testid="composer-link-preview-loading"
      >
        <span
          aria-hidden="true"
          className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300"
        />
        Loading preview…
      </p>
    )
  if (draft.failed)
    return (
      <p
        className="composer-link-preview-status text-gray-600 dark:text-gray-400"
        data-testid="composer-link-preview-failed"
      >
        No preview available. The link will be sent as text.
      </p>
    )
  return null
}

/** A message or comment card. Readers render what the sender attached and never fetch it. */
export function MessageLinkPreview({
  heard,
  preview,
}: {
  heard: HeardClient
  preview: PreviewData
}) {
  return (
    <div className="message-link-preview">
      <PreviewCard heard={heard} preview={preview} variant="compact" />
    </div>
  )
}

/** Plain text with explicit http(s) links made clickable. Other text is never interpreted. */
export function LinkedText({ text }: { text: string }) {
  const segments = linkSegments(text)
  if (!segments.some((segment) => segment.url)) return text
  return segments.map((segment, index) =>
    segment.url ? (
      <a
        key={index}
        href={segment.url}
        target="_blank"
        rel="noopener noreferrer nofollow ugc"
        className="underline decoration-current/50 underline-offset-2 hover:decoration-current"
      >
        {segment.text}
      </a>
    ) : (
      segment.text
    ),
  )
}
