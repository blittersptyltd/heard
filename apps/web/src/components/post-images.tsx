'use client'

import { CloseIconButton } from './close-icon-button'
import { dialogFocusIndicators } from './dialog-focus'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment, HeardClient } from '@heard/core'
import { AttachmentImage } from '@/components/attachment-image'
import { ImageCarousel } from '@/components/image-carousel'

/** Next photo index, clamped like the carousel (no wrapping). */
export function stepPhoto(index: number, delta: number, count: number): number {
  if (count <= 0) return 0
  return Math.max(0, Math.min(count - 1, index + delta))
}

/** A mostly horizontal drag of 50px or more: 1 = next (swiped left), -1 = previous, 0 = none. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy) * 1.5) return 0
  return dx < 0 ? 1 : -1
}

/** Photos on a post. The detail panel can open the full-resolution image above the page. */
export function PostImages({
  heard,
  images,
  zoomable = false,
}: {
  heard: HeardClient
  images: Attachment[]
  zoomable?: boolean
}) {
  const [zoomed, setZoomed] = useState<number | null>(null)
  // After closing the viewer, the carousel shows the photo the viewer ended on.
  // A fresh object each close, so the carousel re-syncs even to the same index.
  const [shown, setShown] = useState<{ index: number } | undefined>(undefined)
  const gesture = useRef({ x: 0, y: 0, moved: false })
  const close = useCallback(() => {
    if (zoomed !== null) setShown({ index: zoomed })
    setZoomed(null)
  }, [zoomed])
  if (images.length === 0) return null
  const several = images.length > 1
  return (
    <>
      <ImageCarousel show={shown}>
        {images.map((image, i) => {
          const photo = (
            <AttachmentImage
              heard={heard}
              attachment={image}
              backdrop
              gifControls
              alt={several ? `Photo ${i + 1} of ${images.length}` : ''}
              fit={several ? 'contain' : 'cover'}
            />
          )
          if (zoomable && image.info.mimetype === 'image/gif') {
            return (
              <div key={image.file?.url ?? image.url ?? i} className="relative h-full">
                {photo}
                <button
                  type="button"
                  aria-label={`Enlarge photo ${i + 1}`}
                  onClick={() => setZoomed(i)}
                  className="absolute top-2 right-2 z-20 flex size-11 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden="true"
                    className="size-5"
                  >
                    <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
                  </svg>
                </button>
              </div>
            )
          }
          return zoomable ? (
            <button
              key={image.file?.url ?? image.url ?? i}
              type="button"
              aria-label={`Enlarge photo ${i + 1}`}
              className="block h-full w-full cursor-zoom-in"
              onPointerDown={(event) => {
                gesture.current = { x: event.clientX, y: event.clientY, moved: false }
              }}
              onPointerMove={(event) => {
                if (
                  Math.hypot(event.clientX - gesture.current.x, event.clientY - gesture.current.y) >
                  8
                )
                  gesture.current.moved = true
              }}
              onPointerCancel={() => {
                gesture.current.moved = true
              }}
              onClick={(event) => {
                if (event.detail === 0 || !gesture.current.moved) setZoomed(i)
              }}
            >
              {photo}
            </button>
          ) : (
            <span key={image.file?.url ?? image.url ?? i} className="contents">
              {photo}
            </span>
          )
        })}
      </ImageCarousel>
      {zoomed !== null &&
        images[zoomed] &&
        createPortal(
          <PhotoGalleryViewer
            heard={heard}
            images={images}
            index={zoomed}
            onIndex={setZoomed}
            onClose={close}
          />,
          document.body,
        )}
    </>
  )
}

/** Full-screen viewer for a post's photos, with previous/next when there are several. */
export function PhotoGalleryViewer({
  heard,
  images,
  index,
  onIndex,
  onClose,
}: {
  heard: HeardClient
  images: Attachment[]
  index: number
  onIndex: (index: number) => void
  onClose: () => void
}) {
  const image = images[index]
  if (!image) return null
  const several = images.length > 1
  const label = several ? `Photo ${index + 1} of ${images.length}` : 'Full-size photo'
  return (
    <PhotoViewerDialog
      onClose={onClose}
      label="Full-size photo"
      navigation={several ? { index, count: images.length, onIndex } : undefined}
    >
      <AttachmentImage
        key={image.file?.url ?? image.url ?? index}
        heard={heard}
        attachment={image}
        fullResolution
        gifControls
        alt={label}
        fit="contain"
      />
    </PhotoViewerDialog>
  )
}

export function PhotoViewer({
  heard,
  image,
  onClose,
}: {
  heard: HeardClient
  image: Attachment
  onClose: () => void
}) {
  return (
    <PhotoViewerDialog onClose={onClose} label="Full-size photo">
      <AttachmentImage
        heard={heard}
        attachment={image}
        fullResolution
        gifControls
        alt="Full-size photo"
        fit="contain"
      />
    </PhotoViewerDialog>
  )
}

/** Shared accessible full-screen viewer for post images and profile photos. */
export function PhotoViewerDialog({
  children,
  onClose,
  label,
  navigation,
}: {
  children: ReactNode
  onClose: () => void
  label: string
  /** Previous/next controls, a counter, arrow keys and swipe for several photos. */
  navigation?: { index: number; count: number; onIndex: (index: number) => void }
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const step = (delta: number) => {
    if (!navigation) return
    const next = stepPhoto(navigation.index, delta, navigation.count)
    if (next !== navigation.index) navigation.onIndex(next)
  }
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const previousFocus = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    element.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      element.close()
      document.body.style.overflow = previousOverflow
      previousFocus?.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      {...dialogFocusIndicators}
      ref={dialog}
      aria-label={label}
      className="photo-viewer"
      onKeyDown={(event) => {
        // Escape closes only this viewer and restores focus to its photo.
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        } else if (navigation && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
          event.preventDefault()
          step(event.key === 'ArrowRight' ? 1 : -1)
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
      <CloseIconButton
        autoFocus
        aria-label="Close photo"
        title="Close photo"
        onClick={onClose}
        className="photo-viewer-close"
      />
      {navigation && (
        <>
          <span data-testid="photo-viewer-count" className="photo-viewer-count" aria-live="polite">
            {navigation.index + 1} / {navigation.count}
          </span>
          <button
            type="button"
            data-testid="photo-viewer-prev"
            aria-label="Previous photo"
            disabled={navigation.index === 0}
            onClick={() => step(-1)}
            className="photo-viewer-nav photo-viewer-prev"
          >
            <ViewerChevron dir="left" />
          </button>
          <button
            type="button"
            data-testid="photo-viewer-next"
            aria-label="Next photo"
            disabled={navigation.index === navigation.count - 1}
            onClick={() => step(1)}
            className="photo-viewer-nav photo-viewer-next"
          >
            <ViewerChevron dir="right" />
          </button>
        </>
      )}
      <div
        className="photo-viewer-image"
        onPointerDown={(event) => {
          if (navigation) swipe.current = { x: event.clientX, y: event.clientY }
        }}
        onPointerUp={(event) => {
          const start = swipe.current
          swipe.current = null
          if (start) step(swipeStep(event.clientX - start.x, event.clientY - start.y))
        }}
        onPointerCancel={() => {
          swipe.current = null
        }}
      >
        {children}
      </div>
    </dialog>
  )
}

function ViewerChevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" width="22" height="22">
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
