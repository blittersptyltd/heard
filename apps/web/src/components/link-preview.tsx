'use client'

import { useEffect, useState, useRef, type ReactNode } from 'react'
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
import { PlayIcon } from './play-icon'
import { youtubeEmbedUrl } from '@/lib/youtube'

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

export function youtubePostPreview(url?: string) {
  return url && youtubeEmbedUrl(url) ? { url, title: 'YouTube video', description: '' } : undefined
}

export function PreviewCard({
  heard,
  preview,
  variant = 'post',
}: {
  heard: HeardClient | null
  preview: LinkPreview | FetchedPreview
  /** `compact` sizes the card for chat bubbles and comments; `composer` is one short row. */
  variant?: 'post' | 'compact' | 'composer'
}) {
  const embed = youtubeEmbedUrl(preview.url)
  if (embed && variant !== 'composer')
    return (
      <YouTubePreview key={embed} heard={heard} preview={preview} embed={embed} variant={variant} />
    )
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
        // eslint-disable-next-line @next/next/no-img-element -- bounded preview data or a same-origin public media URL
        <img src={image} alt="" className="preview-image" />
      ) : image && heard ? (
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

/** No third-party requests until the reader deliberately starts playback. */
function YouTubePreview({
  heard,
  preview,
  embed,
  variant,
}: {
  heard: HeardClient | null
  preview: LinkPreview | FetchedPreview
  embed: string
  variant: 'post' | 'compact'
}) {
  const [playing, setPlaying] = useState(false)
  const playButton = useRef<HTMLButtonElement>(null)
  return (
    <div
      className={`link-preview youtube-preview overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700 ${variant === 'compact' ? 'link-preview-compact' : ''}`}
      data-testid="link-preview"
    >
      <div className="youtube-preview-media">
        {playing ? (
          <iframe
            src={embed}
            title={`YouTube video: ${preview.title}`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button
            type="button"
            ref={playButton}
            className="group youtube-preview-play"
            aria-label={`Play video: ${preview.title}`}
            onClick={(event) => {
              event.stopPropagation()
              setPlaying(true)
            }}
          >
            {typeof preview.image === 'string' ? (
              // eslint-disable-next-line @next/next/no-img-element -- bounded sender-provided thumbnail, never a YouTube request
              <img src={preview.image} alt="" className="preview-image" />
            ) : preview.image && heard ? (
              <AttachmentImage heard={heard} attachment={preview.image} className="preview-image" />
            ) : null}
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex size-14 items-center justify-center rounded-full border border-white/30 bg-black/50 text-white backdrop-blur-sm transition-colors group-hover:bg-black/70 group-focus-visible:bg-black/70 motion-reduce:transition-none">
                <PlayIcon className="size-7" />
              </span>
            </span>
          </button>
        )}
      </div>
      <div className="preview-caption">
        <span className="block text-xs text-gray-600 dark:text-gray-400">YouTube</span>
        <strong className="mt-1 block line-clamp-2 text-base">{preview.title}</strong>
        {preview.description && (
          <span className="mt-1 block line-clamp-2 text-sm opacity-75">{preview.description}</span>
        )}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
          <a
            href={preview.url}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            className="inline-flex min-h-11 items-center text-sm underline"
            onClick={(event) => event.stopPropagation()}
          >
            Open on YouTube
          </a>
          {playing && (
            <button
              type="button"
              className="min-h-11 text-sm underline"
              onClick={(event) => {
                event.stopPropagation()
                setPlaying(false)
                requestAnimationFrame(() => playButton.current?.focus())
              }}
            >
              Stop video
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Readers use the author's saved metadata, never fetching a fresh preview. Older YouTube
 * links can also offer a player, which contacts YouTube only after an explicit play action.
 */
export function PostLinkPreview({
  heard,
  body,
  preview,
  children,
}: {
  heard: HeardClient | null
  body: string
  preview?: PreviewData
  children?: (text: string) => ReactNode
}) {
  const url = firstPostLink(body)
  const card = preview ?? youtubePostPreview(url)
  const displayBody =
    preview && url
      ? body
          .replace(url, '')
          .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n')
          .trim()
      : body
  return (
    <>
      {children?.(displayBody)}
      {(url || preview) && (
        <div className="post-link-preview">
          {card ? (
            <PreviewCard heard={heard} preview={card} />
          ) : url ? (
            <a
              className="block truncate text-sm underline"
              href={url}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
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
