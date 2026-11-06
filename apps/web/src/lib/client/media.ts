'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { cachedAvatar, createMediaCache } from '@/lib/client/media-cache'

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
  avatar = false,
): string | null {
  return useMediaResource(heard, mxc, size, avatar).url
}

/** Exposes loading separately from missing/failed media for avatar placeholders. */
export function useMediaResource(
  heard: HeardClient | null,
  mxc: string | null,
  size: number | null = 128,
  avatar = false,
): { url: string | null; loading: boolean } {
  const [result, setResult] = useState<{
    heard: HeardClient
    mxc: string
    size: number | null
    url: string | null
  } | null>(null)
  useEffect(() => {
    if (!heard || !mxc) return
    let cancelled = false
    let key: string | null = null
    async function load() {
      let url: string | null = null
      try {
        const http = heard!.matrix.mxcUrlToHttp(
          mxc!,
          size ?? undefined,
          size ?? undefined,
          size === null ? undefined : 'crop',
          false,
          true,
          true,
        )
        if (http) {
          key = `${heard!.userId}|${avatar ? 'avatar' : 'media'}|${size ?? 'full'}|${http}`
          const token = heard!.matrix.getAccessToken() ?? ''
          url = await sharedMedia.acquire(key, async () => {
            const fetchImage = async () => {
              const response = await fetch(http, { headers: { Authorization: `Bearer ${token}` } })
              return response.ok ? await response.blob() : null
            }
            return avatar ? cachedAvatar(heard!.userId, http, fetchImage) : fetchImage()
          })
        }
      } catch {
        // A failed image resolves to a placeholder, not a permanent spinner.
      } finally {
        if (!cancelled) setResult({ heard: heard!, mxc: mxc!, size, url })
      }
    }
    void load()
    return () => {
      cancelled = true
      if (key) sharedMedia.release(key)
    }
  }, [heard, mxc, size, avatar])
  if (!mxc) return { url: null, loading: false }
  const current = result?.heard === heard && result?.mxc === mxc && result?.size === size
  return { url: current ? result.url : null, loading: !current }
}
