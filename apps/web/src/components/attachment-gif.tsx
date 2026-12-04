'use client'

import { useEffect, useRef, useState } from 'react'
import { PlayIcon } from './play-icon'
import { scrollRoot } from '@/lib/client/feed-window'

// Only local, already-decrypted pixels are used for the still. The original stays intact.
const stills = new Map<string, string>()

export function AttachmentGif({
  src,
  alt,
  width,
  height,
  fit,
  className,
  backdrop,
  onElement,
}: {
  src: string
  alt: string
  width?: number
  height?: number
  fit: 'cover' | 'contain'
  className: string
  backdrop: boolean
  onElement: (element: HTMLDivElement | null) => void
}) {
  const [still, setStill] = useState(() => stills.get(src) ?? '')
  const [playing, setPlaying] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (still) return
    let cancelled = false
    async function capture() {
      const image = new Image()
      image.src = src
      await image.decode()
      const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob || cancelled) return
      const cached = stills.get(src)
      const url = cached ?? URL.createObjectURL(blob)
      stills.set(src, url)
      setStill(url)
    }
    // If a still cannot be decoded, keep a neutral placeholder and allow explicit playback.
    void capture().catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [src, still])

  useEffect(() => {
    if (!playing || !frame.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) setPlaying(false)
      },
      { root: scrollRoot(frame.current) },
    )
    observer.observe(frame.current)
    const pauseHidden = () => {
      if (document.hidden) setPlaying(false)
    }
    document.addEventListener('visibilitychange', pauseHidden)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', pauseHidden)
    }
  }, [playing])

  const shown = playing ? src : still
  return (
    <div
      ref={(element) => {
        frame.current = element
        onElement(element)
      }}
      className={`attachment-frame ${fit === 'contain' ? 'h-full' : ''}`}
      data-testid="attachment-gif"
      data-playing={playing}
    >
      {backdrop && still && (
        <div
          aria-hidden="true"
          className="attachment-backdrop"
          style={{ backgroundImage: `url("${still}")` }}
        />
      )}
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- local decrypted original or locally generated still
        <img
          src={shown}
          alt={alt}
          width={width}
          height={height}
          data-testid="attachment-image"
          style={
            fit === 'cover' && width && height ? { aspectRatio: `${width} / ${height}` } : undefined
          }
          className={`${fit === 'contain' ? 'h-full w-full object-contain' : 'w-full rounded-lg object-cover'} ${className}`}
        />
      ) : (
        <div
          role="img"
          aria-label={alt || 'GIF preview'}
          data-testid="attachment-loading"
          className={`attachment-placeholder skeleton-block min-h-32 ${fit === 'contain' ? 'h-full w-full' : 'w-full rounded-lg'} ${className}`}
          style={{ aspectRatio: width && height ? `${width} / ${height}` : '4 / 3' }}
        />
      )}
      <button
        type="button"
        aria-label={playing ? 'Pause GIF' : 'Play GIF'}
        onClick={(event) => {
          event.stopPropagation()
          setPlaying((value) => !value)
        }}
        className={`absolute z-20 flex items-center justify-center rounded-full border border-white/30 bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70 focus-visible:bg-black/70 motion-reduce:transition-none ${playing ? 'bottom-2 left-2 size-11' : 'top-1/2 left-1/2 size-14 -translate-x-1/2 -translate-y-1/2'}`}
      >
        {playing ? (
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5" fill="currentColor">
            <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
          </svg>
        ) : (
          <PlayIcon className="size-7" />
        )}
      </button>
      <span
        aria-hidden="true"
        className="absolute right-2 bottom-2 rounded bg-black/75 px-2 py-0.5 text-xs font-medium text-white"
      >
        GIF
      </span>
    </div>
  )
}
