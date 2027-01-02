'use client'
import { OriginLabels } from '@/components/publication-origin'
import { PostDisclosure, BlurredPhoto } from './post-disclosure'
import { useEffect, useState } from 'react'
import { firstLink } from '@heard/core/links'
import type { PostQuote, PostWarnings } from '@heard/core/post-identity'

import { handleOf } from '@/lib/client/profile'
import { ImageCarousel } from './image-carousel'
import { PreviewCard, youtubePostPreview, type FetchedPreview } from './link-preview'
import { SharedPostAuthor } from './shared-post-author'

type Preview = PostWarnings & {
  author: string
  displayName?: string
  avatarUrl?: string | null
  body: string
  href: string
  images?: { url: string; alt: string }[]
  videos?: { url: string; poster?: string }[]
  preview?: FetchedPreview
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
  const linkCard = post ? (post.preview ?? youtubePostPreview(firstLink(post.body))) : undefined
  const caption = post && (
    <a
      href={post.href}
      aria-label={'Open original post by ' + handle}
      className="pointer-events-auto block px-3 pt-2 pb-3 focus-visible:outline-offset-[-2px]"
    >
      <span className="line-clamp-4 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        {post.body}
      </span>
    </a>
  )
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
          <PostDisclosure
            key={post.href}
            postId={post.href}
            photoCount={post.images?.length}
            hasVideo={!!post.videos?.length}
            photoPreview={<BlurredPhoto src={post.images?.[0]?.url} />}
            contentWarning={post.contentWarning}
            sensitive={
              post.sensitive && Boolean(post.images?.length || post.videos?.length || linkCard)
            }
            caption={<p className="px-3 pt-2 whitespace-pre-wrap">{post.body}</p>}
          >
            <OriginLabels origin={post.disclosure} />
            {!post.sensitive && caption}
            {post.images?.length || post.videos?.length || linkCard ? (
              <div className="pointer-events-auto">
                {post.images?.length ? (
                  <ImageCarousel>
                    {post.images.map((image, i) => (
                      <a
                        href={post.href}
                        key={i}
                        aria-label={`Open original photo ${i + 1}`}
                        className="block h-full"
                      >
                        <img
                          loading="lazy"
                          className="mx-auto h-full max-h-72 w-full object-contain"
                          src={image.url}
                          alt={image.alt}
                        />
                      </a>
                    ))}
                  </ImageCarousel>
                ) : null}
                {post.videos?.map((video) => (
                  <video
                    key={video.url}
                    controls
                    playsInline
                    preload="none"
                    poster={video.poster}
                    src={video.url}
                    aria-label="Quoted video"
                    className="max-h-72 w-full bg-black"
                  />
                ))}
                {linkCard && <PreviewCard heard={null} preview={linkCard} variant="compact" />}
              </div>
            ) : null}
            {post.sensitive && caption}
          </PostDisclosure>
        </>
      ) : (
        <p className="p-3">
          {result?.query === query ? 'Quoted post unavailable.' : 'Loading quoted post…'}
        </p>
      )}
    </blockquote>
  )
}
