'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Attachment, HeardClient } from '@heard/core'
import { AttachmentImage } from '@/components/attachment-image'
import { ImageCarousel } from '@/components/image-carousel'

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
  const [zoomed, setZoomed] = useState<Attachment | null>(null)
  const gesture = useRef({ x: 0, y: 0, moved: false })
  const close = useCallback(() => setZoomed(null), [])
  if (images.length === 0) return null
  const several = images.length > 1
  return (
    <>
      <ImageCarousel>
        {images.map((image, i) => {
          const photo = (
            <AttachmentImage
              heard={heard}
              attachment={image}
              backdrop
              alt={several ? `Photo ${i + 1} of ${images.length}` : ''}
              fit={several ? 'contain' : 'cover'}
            />
          )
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
                if (event.detail === 0 || !gesture.current.moved) setZoomed(image)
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
      {zoomed &&
        createPortal(<PhotoViewer heard={heard} image={zoomed} onClose={close} />, document.body)}
    </>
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
}: {
  children: ReactNode
  onClose: () => void
  label: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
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
      ref={dialog}
      aria-label={label}
      className="photo-viewer"
      onKeyDown={(event) => {
        // Escape closes only this viewer and restores focus to its photo.
        event.stopPropagation()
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
      <button
        type="button"
        autoFocus
        aria-label="Close photo"
        onClick={onClose}
        className="photo-viewer-close"
      >
        <span aria-hidden="true">✕</span> Close
      </button>
      <div className="photo-viewer-image">{children}</div>
    </dialog>
  )
}
