'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { HeardClient, HeardPost } from '@heard/core'
import { hasMarkdownFormatting } from '@/lib/markdown-formatting'
import { MessageActions, MessagePresentation } from './message-markdown'
import { PostMarkdown } from './post-markdown'
import { PostImages } from './post-images'
import { AttachmentVideo } from './attachment-video'
import { PostLinkPreview } from './link-preview'

type ReadingPost = Pick<HeardPost, 'body' | 'mentions'> &
  Partial<Pick<HeardPost, 'images' | 'videos' | 'preview'>>

/** Text selection and links keep their normal behaviour; a button also offers keyboard access. */
export function PostReadingView({
  heard,
  post,
  author,
}: {
  heard: HeardClient
  post: ReadingPost
  author: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div
      className="post-reading-entry mt-4 min-w-0 text-base leading-relaxed"
      data-testid="post-reading-text"
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey
        )
          return
        if (
          (event.target as Element).closest(
            'a, button, input, textarea, select, [role="button"], pre, code',
          )
        )
          return
        if (window.getSelection()?.toString()) return
        setOpen(true)
      }}
    >
      <button
        type="button"
        className="post-reading-trigger"
        aria-label="Open reading view"
        title="Open reading view"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 9h8M8 13h8M8 17h5" />
        </svg>
      </button>
      <PostMarkdown heard={heard} text={post.body} mentions={post.mentions} />
      {open &&
        createPortal(
          <ReadingDialog
            heard={heard}
            post={post}
            author={author}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </div>
  )
}

function ReadingDialog({
  heard,
  post,
  author,
  onClose,
}: {
  heard: HeardClient
  post: ReadingPost
  author: string
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const previousFocus = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    const previousPadding = document.body.style.paddingRight
    const scrollbar = window.innerWidth - document.documentElement.clientWidth
    // Removing the scrollbar must not reflow the cards or the underlying preview.
    if (scrollbar > 0)
      document.body.style.paddingRight = `${parseFloat(getComputedStyle(document.body).paddingRight) + scrollbar}px`
    document.body.style.overflow = 'hidden'
    element.showModal()
    return () => {
      element.close()
      document.body.style.overflow = previousOverflow
      document.body.style.paddingRight = previousPadding
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className="post-reader"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        // Escape closes the reader, not the selected post behind it.
        event.stopPropagation()
        if (event.key === 'Tab') {
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), a[href], video[controls], [tabindex="0"]',
            ),
          ).filter((element) => element.getClientRects().length > 0)
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last?.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first?.focus()
          }
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onClick={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <MessagePresentation text={post.body} markdown={hasMarkdownFormatting(post.body)}>
        <section className="post-reader-surface">
          <header className="post-reader-header">
            <div className="min-w-0 flex-1">
              <h2 id={titleId} className="font-medium">
                Reading view
              </h2>
              <p className="truncate text-sm text-gray-500 dark:text-gray-400">{author}</p>
            </div>
            <div className="flex items-center" role="group" aria-label="Reading actions">
              <MessageActions noun="post" />
              <button
                type="button"
                autoFocus
                className="post-reader-close"
                aria-label="Close reading view"
                onClick={onClose}
              >
                <span aria-hidden="true">✕</span>
                <span>Close</span>
              </button>
            </div>
          </header>
          <div className="post-reader-content" tabIndex={0} role="region" aria-label="Post content">
            <div>
              <div className="focus-images">
                <PostImages heard={heard} images={post.images ?? []} zoomable />
                {post.videos?.map((video) => (
                  <AttachmentVideo
                    key={video.file?.url ?? video.url}
                    heard={heard}
                    attachment={video}
                  />
                ))}
              </div>
              <PostLinkPreview heard={heard} body={post.body} preview={post.preview}>
                {() =>
                  post.body ? (
                    <div className="mt-4">
                      <PostMarkdown heard={heard} text={post.body} mentions={post.mentions} />
                    </div>
                  ) : null
                }
              </PostLinkPreview>
            </div>
          </div>
        </section>
      </MessagePresentation>
    </dialog>
  )
}
