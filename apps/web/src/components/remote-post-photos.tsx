'use client'
import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
export function RemotePostPhoto({
  heard,
  src,
  alt,
}: {
  heard: HeardClient
  src: string
  alt: string
}) {
  const [image, setImage] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    let link = ''
    async function load() {
      const response = await fetch(src, {
        headers: { Authorization: 'Bearer ' + heard.matrix.getAccessToken() },
        signal: abort.signal,
      })
      if (!response.ok) return
      const blob = await response.blob()
      if (abort.signal.aborted) return
      link = URL.createObjectURL(blob)
      setImage(link)
    }
    void load().catch(() => {})
    return () => {
      abort.abort()
      if (link) URL.revokeObjectURL(link)
    }
  }, [heard, src])
  // eslint-disable-next-line @next/next/no-img-element -- the authorized preview is a local object URL.
  return image ? (
    <img src={image} alt={alt} className="my-2 max-h-96 w-full rounded-xl object-contain" />
  ) : null
}
