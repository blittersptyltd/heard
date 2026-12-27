'use client'
import { useEffect, useRef, useState } from 'react'
import type { HeardClient } from '@heard/core'
export function RemotePostPhoto({
  heard,
  src,
  alt,
  thumbnail = false,
}: {
  heard: HeardClient
  src: string
  alt: string
  thumbnail?: boolean
}) {
  const placeholder = useRef<HTMLDivElement>(null)
  const [image, setImage] = useState<string | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    let link = ''
    async function load() {
      if (new URL(src, location.href).origin !== location.origin) throw Error()
      const response = await fetch(src, {
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + heard.matrix.getAccessToken() },
        signal: abort.signal,
      })
      if (!response.ok) throw Error()
      const blob = await response.blob()
      if (abort.signal.aborted) return
      link = URL.createObjectURL(blob)
      setImage(link)
    }
    const start = () =>
      void load().catch(() => {
        if (!abort.signal.aborted) setImage('')
      })
    let observer: IntersectionObserver | undefined
    if (thumbnail && placeholder.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return
          observer?.disconnect()
          start()
        },
        { rootMargin: '200px' },
      )
      observer.observe(placeholder.current)
    } else start()
    return () => {
      observer?.disconnect()
      abort.abort()
      if (link) URL.revokeObjectURL(link)
    }
  }, [heard, src, thumbnail])
  if (image === null)
    return (
      <div
        ref={placeholder}
        aria-label="Loading image"
        role="status"
        className={
          (thumbnail ? 'preview-image' : 'w-full aspect-[4/3]') +
          ' bg-gray-700 motion-safe:animate-pulse'
        }
      />
    )
  if (!image && thumbnail) return null
  if (!image)
    return <div className="p-4 text-center text-sm text-white">{alt || 'Image unavailable'}</div>
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the authorized preview is a local object URL.
    <img
      src={image}
      alt={alt}
      className={thumbnail ? 'preview-image' : 'max-h-96 w-full object-contain'}
    />
  )
}
