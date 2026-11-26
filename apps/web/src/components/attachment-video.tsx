'use client'

import { PlayIcon } from './play-icon'

import { useEffect, useRef, useState } from 'react'
import { downloadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { createVideoPoster } from '@/lib/client/videos'
import { AttachmentImage } from './attachment-image'

/** Missing posters are previewed locally when visible. No shared plaintext cache. */
export function AttachmentVideo({
  heard,
  attachment,
}: {
  heard: HeardClient
  attachment: Attachment
}) {
  return (
    <VideoPlayer
      key={attachment.file?.url ?? attachment.url}
      heard={heard}
      attachment={attachment}
    />
  )
}

function VideoPlayer({ heard, attachment }: { heard: HeardClient; attachment: Attachment }) {
  // Timeline refreshes recreate descriptors. Keep the loaded source until the media ID changes.
  const [source] = useState(attachment)
  const [requested, setRequested] = useState(false)
  const [previewVisible, setPreviewVisible] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [poster, setPoster] = useState<string | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const player = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (source.thumbnail || !container.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setPreviewVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [source])
  const shouldLoad = requested || previewVisible
  useEffect(() => {
    if (!shouldLoad) return
    let cancelled = false
    let url: string | undefined
    let posterUrl: string | undefined
    const controller = new AbortController()
    async function load() {
      try {
        const blob = await downloadAttachment(heard.matrix, source)
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setSrc(url)
        if (!source.thumbnail) {
          try {
            const preview = await createVideoPoster(blob, { signal: controller.signal })
            if (cancelled) return
            posterUrl = URL.createObjectURL(preview.thumbnail.blob)
            setPoster(posterUrl)
          } catch {
            // A preview failure must never prevent explicit playback.
            if (!cancelled) setPreviewFailed(true)
          }
        }
      } catch {
        if (!cancelled) {
          setError('Could not load the video. Try again.')
          setRequested(false)
        }
      }
    }
    void load()
    return () => {
      cancelled = true
      controller.abort()
      if (posterUrl) URL.revokeObjectURL(posterUrl)
      if (url) URL.revokeObjectURL(url)
    }
  }, [heard, source, shouldLoad, loadAttempt])
  useEffect(() => {
    const video = player.current
    if (!video) return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) video.pause()
    })
    observer.observe(video)
    const pauseHidden = () => {
      if (document.hidden) video.pause()
    }
    document.addEventListener('visibilitychange', pauseHidden)
    return () => {
      video.pause()
      observer.disconnect()
      document.removeEventListener('visibilitychange', pauseHidden)
    }
  }, [src, requested])
  const seconds = Math.ceil((attachment.info.duration ?? 0) / 1000)
  return (
    <div
      className="my-2 w-full overflow-hidden rounded-lg bg-black text-white"
      ref={container}
      data-testid="attachment-video"
    >
      {src && requested ? (
        <video
          ref={player}
          src={src}
          poster={poster ?? undefined}
          controls
          playsInline
          autoPlay
          aria-label="Video player"
          className="max-h-[65dvh] w-full object-contain"
          onError={() =>
            setError(
              'This browser cannot play this video. Try another browser or ask for an MP4 export.',
            )
          }
        />
      ) : (
        <button
          type="button"
          aria-label="Play video"
          aria-busy={requested}
          disabled={requested}
          className="group relative block w-full min-h-32 cursor-pointer"
          onClick={() => {
            if (error && !src) setLoadAttempt((attempt) => attempt + 1)
            setError('')
            setRequested(true)
          }}
        >
          {poster && (
            // eslint-disable-next-line @next/next/no-img-element -- local, ephemeral decrypted poster
            <img src={poster} alt="Video preview" className="max-h-[65dvh] w-full object-contain" />
          )}
          {!poster && !source.thumbnail && (
            <span
              data-testid="video-preview-placeholder"
              className="flex min-h-40 max-h-[65dvh] items-end justify-center bg-neutral-800 p-3 pb-12 text-sm text-white/80"
              style={{
                aspectRatio: `var(--video-preview-ratio, ${source.info.w && source.info.h ? `${source.info.w} / ${source.info.h}` : '16 / 9'})`,
              }}
            >
              {previewFailed ? 'Preview unavailable' : 'Preparing preview…'}
            </span>
          )}
          {attachment.thumbnail && (
            <AttachmentImage heard={heard} attachment={attachment.thumbnail} />
          )}
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex size-14 items-center justify-center rounded-full border border-white/30 bg-black/50 text-white backdrop-blur-sm transition-colors group-hover:bg-black/70 group-focus-visible:bg-black/70 motion-reduce:transition-none">
              {requested ? (
                <>
                  <span
                    className="size-6 animate-spin rounded-full border-2 border-white/30 border-t-white motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span className="sr-only">Loading video…</span>
                </>
              ) : (
                <PlayIcon className="size-7" />
              )}
            </span>
          </span>
          <span className="absolute right-2 bottom-2 rounded bg-black/75 px-2 text-sm">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
        </button>
      )}
      {error && (
        <p role="alert" className="p-3 text-sm">
          {error}
        </p>
      )}
    </div>
  )
}
