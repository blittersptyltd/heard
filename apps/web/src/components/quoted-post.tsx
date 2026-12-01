'use client'
import { useEffect, useState } from 'react'
import type { PostQuote } from '@heard/core/post-identity'

type Preview = { author: string; body: string; href: string; image?: { url: string; alt: string } }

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
  return (
    <blockquote
      aria-label="Quoted post"
      className="relative z-10 my-3 min-w-0 overflow-hidden rounded-xl border border-current/20 text-left text-sm"
    >
      {post ? (
        <a href={post.href} className="pointer-events-auto block px-3 py-2">
          <strong className="block break-all">{post.author.split(':')[0]}</strong>
          <span className="line-clamp-4 whitespace-pre-wrap">{post.body}</span>
          {post.image && (
            <img
              loading="lazy"
              className="mt-2 max-h-60 w-full rounded-lg object-contain"
              src={post.image.url}
              alt={post.image.alt}
            />
          )}
        </a>
      ) : (
        <p className="p-3">
          {result?.query === query ? 'Quoted post unavailable.' : 'Loading quoted post…'}
        </p>
      )}
    </blockquote>
  )
}
