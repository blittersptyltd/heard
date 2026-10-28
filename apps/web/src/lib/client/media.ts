'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { createMediaCache } from '@/lib/client/media-cache'

/** One fetch per image and size, shared by every component showing it. */
const sharedMedia = createMediaCache()

/**
 * Resolves an mxc:// URL to an object URL through the authenticated media API.
 * Servers may refuse unauthenticated media, so <img src> cannot point at mxc directly.
 * Components showing the same image share a single request and object URL.
 */
export function useMediaUrl(
  heard: HeardClient | null,
  mxc: string | null,
  size: number | null = 128,
): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!heard || !mxc) return
    let cancelled = false
    const http = heard.matrix.mxcUrlToHttp(
      mxc,
      size ?? undefined,
      size ?? undefined,
      size === null ? undefined : 'crop',
      false,
      true,
      true,
    )
    if (!http) return
    const key = `${size ?? 'full'}|${http}`
    const token = heard.matrix.getAccessToken() ?? ''
    void sharedMedia
      .acquire(key, () =>
        fetch(http, { headers: { Authorization: `Bearer ${token}` } }).then((res) =>
          res.ok ? res.blob() : null,
        ),
      )
      .then((objectUrl) => {
        if (!cancelled && objectUrl) setUrl(objectUrl)
      })
    return () => {
      cancelled = true
      sharedMedia.release(key)
    }
  }, [heard, mxc, size])
  return url
}
