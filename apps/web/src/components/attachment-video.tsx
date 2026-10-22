'use client'

import { useEffect, useRef, useState } from 'react'
import { downloadAttachment, type Attachment, type HeardClient } from '@heard/core'
import { AttachmentImage } from './attachment-image'

/** Downloads and decrypts only after a deliberate play action. No shared plaintext cache. */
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
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState('')
  const player = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!requested) return
    let cancelled = false
    let url: string | undefined
    async function load() {
      try {
        const blob = await downloadAttachment(heard.matrix, source)
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setSrc(url)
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
      if (url) URL.revokeObjectURL(url)
    }
  }, [heard, source, requested])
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
  }, [src])
  const seconds = Math.ceil((attachment.info.duration ?? 0) / 1000)
  return (
    <div
      className="my-2 w-full overflow-hidden rounded-lg bg-black text-white"
      data-testid="attachment-video"
    >
      {src ? (
        <video
          ref={player}
          src={src}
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
          disabled={requested}
          className="relative block w-full min-h-32 cursor-pointer"
          onClick={() => {
            setError('')
            setRequested(true)
          }}
        >
          {attachment.thumbnail && (
            <AttachmentImage heard={heard} attachment={attachment.thumbnail} />
          )}
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="rounded-full bg-black/75 px-4 py-2">
              {requested ? 'Loading video…' : '▶ Play video'}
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
