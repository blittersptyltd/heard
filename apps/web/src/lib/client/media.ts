'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'

/**
 * Resolves an mxc:// URL to an object URL through the authenticated media API.
 * Servers may refuse unauthenticated media, so <img src> cannot point at mxc directly.
 */
export function useMediaUrl(
  heard: HeardClient | null,
  mxc: string | null,
  size: number | null = 128,
): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!heard || !mxc) return
    let objectUrl: string | null = null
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
    fetch(http, { headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` } })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob || cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [heard, mxc, size])
  return url
}
