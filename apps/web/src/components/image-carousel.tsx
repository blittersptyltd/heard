'use client'

import { Children, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

/** A mostly horizontal drag of 50px or more: 1 = next (swiped left), -1 = previous, 0 = none. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy) * 1.5) return 0
  return dx < 0 ? 1 : -1
}

/** Which slide is in view. `clientWidth` is one slide. */
export function indexFromScroll(scrollLeft: number, clientWidth: number, count: number): number {
  if (count <= 1 || clientWidth <= 0) return 0
  const index = Math.round(scrollLeft / clientWidth)
  return Math.min(count - 1, Math.max(0, index))
}

/**
 * One photo, full width. Two or more: a horizontal snap carousel with dots,
 * a counter, and previous/next controls. Swipe still works on touch.
 */
export function ImageCarousel({
  children,
  show,
}: {
  children: ReactNode
  /** Jump to this slide when the object changes, e.g. the photo a full-screen viewer closed on. */
  show?: { index: number }
}) {
  const slides = Children.toArray(children).filter(Boolean)
  const scroller = useRef<HTMLDivElement>(null)
  const indicatorTouch = useRef<{ x: number; y: number } | null>(null)
  const [index, setIndex] = useState(0)
  const count = slides.length
  const [synced, setSynced] = useState(show)
  if (show !== synced) {
    // Adjust during render (not in an effect) when asked to show another slide.
    setSynced(show)
    if (show && count > 1) setIndex(Math.max(0, Math.min(count - 1, show.index)))
  }

  useEffect(() => {
    if (!show || count <= 1) return
    const clamped = Math.max(0, Math.min(count - 1, show.index))
    const el = scroller.current
    if (el && el.clientWidth > 0) el.scrollTo({ left: clamped * el.clientWidth, behavior: 'auto' })
  }, [show, count])

  if (slides.length === 0) return null
  if (slides.length === 1) {
    return (
      <div data-testid="post-images" className="mt-3">
        {slides[0]}
      </div>
    )
  }

  function go(next: number): void {
    const clamped = Math.max(0, Math.min(slides.length - 1, next))
    setIndex(clamped)
    const el = scroller.current
    if (!el || el.clientWidth <= 0) return
    const reduce =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ left: clamped * el.clientWidth, behavior: reduce ? 'auto' : 'smooth' })
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      go(index + 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      go(index - 1)
    }
  }

  return (
    <div
      data-testid="post-images"
      data-carousel="true"
      data-swipe-ignore=""
      className="mt-3"
      onKeyDown={onKeyDown}
      role="region"
      aria-roledescription="carousel"
      aria-label="Post photos"
    >
      <div className="relative overflow-hidden rounded-lg">
        <div
          ref={scroller}
          data-testid="image-carousel"
          onScroll={() => {
            const el = scroller.current
            if (!el) return
            const next = indexFromScroll(el.scrollLeft, el.clientWidth, slides.length)
            setIndex((current) => (current === next ? current : next))
          }}
          className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain motion-safe:scroll-smooth [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {slides.map((slide, i) => (
            <div
              key={i}
              data-testid="image-carousel-slide"
              className="min-w-full shrink-0 snap-start"
              aria-label={`Photo ${i + 1} of ${slides.length}`}
            >
              <div className="relative aspect-[4/5] overflow-hidden bg-[#F7F2EA] dark:bg-[#241c16]">
                <div className="absolute inset-0">{slide}</div>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          data-testid="image-carousel-prev"
          aria-label="Previous photo"
          disabled={index === 0}
          onClick={() => go(index - 1)}
          className="absolute top-1/2 left-2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-[#F7F2EA]/90 text-[#3F2A1D] shadow-sm disabled:pointer-events-none disabled:opacity-0 dark:bg-black/50 dark:text-white"
        >
          <Chevron dir="left" />
        </button>
        <button
          type="button"
          data-testid="image-carousel-next"
          aria-label="Next photo"
          disabled={index === slides.length - 1}
          onClick={() => go(index + 1)}
          className="absolute top-1/2 right-2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-[#F7F2EA]/90 text-[#3F2A1D] shadow-sm disabled:pointer-events-none disabled:opacity-0 dark:bg-black/50 dark:text-white"
        >
          <Chevron dir="right" />
        </button>
      </div>
      <div
        className="mt-2 flex touch-pan-y items-center justify-center gap-3"
        onTouchStart={(event) => {
          const point = event.touches[0]
          indicatorTouch.current =
            event.touches.length === 1 && point ? { x: point.clientX, y: point.clientY } : null
        }}
        onTouchCancel={() => {
          indicatorTouch.current = null
        }}
        onTouchEnd={(event) => {
          const start = indicatorTouch.current
          indicatorTouch.current = null
          const end = event.changedTouches[0]
          if (!start || !end) return
          const step = swipeStep(end.clientX - start.x, end.clientY - start.y)
          if (step) go(index + step)
        }}
      >
        <div data-testid="image-carousel-dots" className="flex items-center gap-1.5">
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              data-testid="image-carousel-dot"
              aria-label={`Photo ${i + 1} of ${slides.length}`}
              aria-current={i === index ? 'true' : undefined}
              onClick={() => go(i)}
              className={`h-1.5 rounded-full ${
                i === index ? 'w-4 bg-gray-900 dark:bg-white' : 'w-1.5 bg-gray-300 dark:bg-gray-600'
              }`}
            />
          ))}
        </div>
        <span data-testid="image-carousel-count" className="text-xs text-gray-500 tabular-nums">
          {index + 1} / {slides.length}
        </span>
      </div>
    </div>
  )
}

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4">
      <path
        d={dir === 'left' ? 'M12 4 L6 10 L12 16' : 'M8 4 L14 10 L8 16'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
