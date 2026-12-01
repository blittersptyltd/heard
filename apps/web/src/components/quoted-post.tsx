'use client'
import { useEffect, useState } from 'react'
import type { PostQuote } from '@heard/core/post-identity'

import { handleOf } from '@/lib/client/profile'
import { SharedPostAuthor } from './shared-post-author'

type Preview = {
  author: string
  displayName?: string
  avatarUrl?: string | null
  body: string
  href: string
  image?: { url: string; alt: string }
}

export function QuotedPost({ original, writer }: { original: PostQuote; writer: string }) {
  const query = new URLSearchParams({ ...original, writer }).toString()
  const [result, setResult] = useState<{ query: string; post: Preview | null }>()
  useEffect(() => {
    const controller = new AbortController()
    let seq = 0
    async function load() {
      const request = ++seq
      let post = null
      try {
        const res = await fetch('/api/activitypub/quotes?' + query, {
          signal: controller.signal,
          cache: 'no-store',
        })
        if (res.ok) post = await res.json()
      } catch {
        /* A failed permission check hides the preview. */
      }
      if (!controller.signal.aborted && request === seq) setResult({ query, post })
    }
    void load()
    const timer = setInterval(load, 30000)
    window.addEventListener('focus', load)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('focus', load)
    }
  }, [query])
  const post = result?.query === query && result.post
  const handle = post ? handleOf(post.author) : ''
  return (
    <blockquote
      aria-label="Quoted post"
      className="quoted-post relative z-10 my-3 min-w-0 overflow-hidden rounded-2xl border border-current/15 bg-white/35 text-left text-sm dark:bg-black/15"
    >
      {post ? (
        <>
          <div className="px-3 pt-3">
            <SharedPostAuthor {...post} />
          </div>
          <a
            href={post.href}
            aria-label={'Open original post by ' + handle}
            className="pointer-events-auto block px-3 pt-2 pb-3 focus-visible:outline-offset-[-2px]"
          >
            <span className="line-clamp-4 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
              {post.body}
            </span>
            {post.image && (
              <img
                loading="lazy"
                className="mt-2 max-h-60 w-full rounded-lg object-contain"
                src={post.image.url}
                alt={post.image.alt}
              />
            )}
          </a>
        </>
      ) : (
        <p className="p-3">
          {result?.query === query ? 'Quoted post unavailable.' : 'Loading quoted post…'}
        </p>
      )}
    </blockquote>
  )
}
