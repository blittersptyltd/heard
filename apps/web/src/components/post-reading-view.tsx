'use client'

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import type { HeardClient, HeardPost } from '@heard/core'
import { CloseIconButton } from './close-icon-button'
import { dialogFocusIndicators } from './dialog-focus'
import { PostMarkdown } from './post-markdown'

const ReadingContext = createContext<{ open: () => void; focused: boolean } | null>(null)

/** Promote the same post into the top layer, retaining comments, drafts and media state. */
export function PostFocusView({
  children,
  onActivate,
  label = 'Focused post',
  onClose,
  author,
  actions,
}: {
  children: ReactNode
  onActivate?: () => void
  label?: string
  onClose?: () => void
  author: ReactNode
  actions: ReactNode
}) {
  const [focused, setFocused] = useState(Boolean(onClose))
  const [height, setHeight] = useState<number>()
  const slot = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (!focused) {
      if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true })
      return
    }
    const previousFocus = returnFocus.current ?? (document.activeElement as HTMLElement | null)
    const overflow = document.body.style.overflow
    const padding = document.body.style.paddingRight
    const scrollbar = window.innerWidth - document.documentElement.clientWidth
    if (scrollbar > 0)
      document.body.style.paddingRight = `${parseFloat(getComputedStyle(document.body).paddingRight) + scrollbar}px`
    document.body.style.overflow = 'hidden'
    element.close()
    element.showModal()
    closeButton.current?.focus({ preventScroll: true })
    return () => {
      element.close()
      // Keep the post mounted in its original slot after leaving modal mode.
      element.open = true
      document.body.style.overflow = overflow
      document.body.style.paddingRight = padding
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [focused])
  const close = () => {
    if (onClose) onClose()
    else setFocused(false)
  }
  return (
    <ReadingContext.Provider
      value={{
        focused,
        open: () => {
          returnFocus.current = document.activeElement as HTMLElement | null
          setHeight(slot.current?.getBoundingClientRect().height)
          onActivate?.()
          setFocused(true)
        },
      }}
    >
      <div ref={slot} style={focused ? { height } : undefined} className="min-w-0">
        <dialog
          {...dialogFocusIndicators}
          ref={dialog}
          id={onClose ? 'post-focus' : undefined}
          open
          role={focused ? 'dialog' : 'presentation'}
          aria-label={focused ? label : undefined}
          className={focused ? 'post-reader' : 'post-reader-inline'}
          onKeyDown={(event) => {
            if (!focused) return
            event.stopPropagation()
            if (event.defaultPrevented) return
            if (event.key === 'Tab') {
              const controls = Array.from(
                event.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), video[controls], [tabindex="0"], [contenteditable="true"]',
                ),
              ).filter((element) => element.getClientRects().length > 0 && element.tabIndex >= 0)
              const first = controls[0],
                last = controls[controls.length - 1]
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
              close()
            }
          }}
          onCancel={(event) => {
            if (focused) {
              event.preventDefault()
              event.stopPropagation()
              close()
            }
          }}
          onClick={(event) => {
            if (!focused) return
            event.stopPropagation()
            if (event.target === event.currentTarget) close()
          }}
        >
          <section className={focused ? 'post-reader-surface' : 'contents'}>
            <header className="post-reader-header">
              <div className="post-reader-author">{author}</div>
              <div role="group" aria-label="Post actions" className="post-reader-actions">
                {actions}
                <CloseIconButton
                  ref={closeButton}
                  className="post-reader-close"
                  hidden={!focused}
                  aria-label="Close focused post"
                  title="Close post"
                  onClick={close}
                />
              </div>
            </header>
            <div
              className={focused ? 'post-reader-content' : 'contents'}
              tabIndex={focused ? 0 : undefined}
              role={focused ? 'region' : undefined}
              aria-label={focused ? 'Post content' : undefined}
            >
              {children}
            </div>
          </section>
        </dialog>
      </div>
    </ReadingContext.Provider>
  )
}

/** Clicking text focuses the whole post; selection, links and code retain normal behaviour. */
export function PostReadingView({
  heard,
  post,
}: {
  heard: HeardClient
  post: Pick<HeardPost, 'body' | 'mentions'>
}) {
  const reading = useContext(ReadingContext)
  return (
    <div
      className={`mt-4 min-w-0 text-base leading-relaxed ${reading?.focused ? '' : 'post-reading-entry'}`}
      data-testid="post-reading-text"
      onClick={(event) => {
        if (
          !reading ||
          reading.focused ||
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
        reading.open()
      }}
    >
      <button
        hidden={reading?.focused}
        type="button"
        className="post-reading-trigger"
        aria-label="Focus post"
        title="Focus post"
        aria-haspopup="dialog"
        onClick={() => reading?.open()}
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
    </div>
  )
}

/** The reader owns the responsive split, scrollable thread and composer position. */
export function PostDiscussion({
  id,
  count,
  error,
  children,
  composer,
  listRef,
}: {
  id?: string
  count: number
  error?: string
  children: ReactNode
  composer: ReactNode
  listRef?: Ref<HTMLDivElement>
}) {
  return (
    <section
      id={id}
      className="post-discussion"
      data-testid="comments"
      aria-label="Comments"
      tabIndex={-1}
    >
      <h3 className="post-discussion-heading font-medium">Comments ({count})</h3>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <div
        className="post-discussion-list space-y-4"
        ref={listRef}
        role="region"
        aria-label="Comment thread"
        tabIndex={0}
      >
        {children}
      </div>
      <div className="post-discussion-composer">{composer}</div>
    </section>
  )
}
