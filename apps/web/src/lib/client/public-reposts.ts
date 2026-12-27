'use client'
import { postWarnings, type PostWarnings } from '@heard/core/post-identity'
import { useEffect, useState } from 'react'
import type { HeardPost } from '@heard/core'

export interface SharedPost extends PostWarnings {
  id: string
  publisher: string
  created: string
  author: string
  displayName?: string
  avatarUrl?: string | null
  body: string
  href: string
  preview?: NonNullable<HeardPost['repost']>['preview']
  photos?: NonNullable<HeardPost['repost']>['photos']
  room: string
}
export function boostPost(row: SharedPost): HeardPost {
  return {
    eventId: row.id,
    roomId: row.room,
    author: '@' + row.publisher + ':' + process.env.NEXT_PUBLIC_SERVER_NAME,
    ts: Date.parse(row.created),
    ...postWarnings(row),
    body: row.body,
    images: [],
    mentions: [],
    wasEncrypted: false,
    repost: {
      ...(row.author.startsWith('https://') ? { remoteRepostId: row.id } : {}),
      ...postWarnings(row),
      author: row.author,
      href: row.href,
      photos: row.photos,
      preview: row.preview,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
    },
  }
}
export function usePublicReposts(names: string[]) {
  const key = JSON.stringify([...new Set(names)].sort())
  const [state, setState] = useState<{ key: string; posts: HeardPost[] }>()
  useEffect(() => {
    const names = JSON.parse(key) as string[]
    if (!names.length) return
    const controller = new AbortController()
    let version = 0
    async function load() {
      const seq = ++version
      const rows: SharedPost[] = []
      for (let i = 0; i < names.length; i += 50) {
        const query = new URLSearchParams(names.slice(i, i + 50).map((n) => ['by', n]))
        const res = await fetch('/api/activitypub/reposts?' + query, { signal: controller.signal })
        if (!res.ok) return
        rows.push(...(await res.json()))
      }
      if (!controller.signal.aborted && version === seq)
        setState({ key, posts: rows.map(boostPost) })
    }
    const refresh = () => void load().catch(() => {})
    refresh()
    window.addEventListener('heard:reposts-updated', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      window.removeEventListener('heard:reposts-updated', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [key])
  return state?.key === key ? state.posts : []
}
