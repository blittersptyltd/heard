'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'

export interface PhotoTransform {
  scale: number
  x: number
  y: number
}
export const FIT_PHOTO: PhotoTransform = { scale: 1, x: 0, y: 0 }
export function constrainPhoto(
  view: PhotoTransform,
  image: { width: number; height: number },
  viewport: { width: number; height: number },
): PhotoTransform {
  const scale = Math.min(5, Math.max(1, view.scale))
  const x = Math.max(0, (image.width * scale - viewport.width) / 2)
  const y = Math.max(0, (image.height * scale - viewport.height) / 2)
  return { scale, x: Math.max(-x, Math.min(x, view.x)), y: Math.max(-y, Math.min(y, view.y)) }
}
/** Keep the pixel under the mouse stationary as the image grows. */
export function zoomPhoto(
  view: PhotoTransform,
  scale: number,
  point = { x: 0, y: 0 },
): PhotoTransform {
  scale = Math.min(5, Math.max(1, scale))
  const ratio = scale / view.scale
  return { scale, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }
}

export function PhotoZoom({
  children,
  dialog,
  onSwipe,
  onClose,
}: {
  children: ReactNode
  dialog: RefObject<HTMLDialogElement | null>
  onSwipe: (dx: number, dy: number) => void
  onClose: () => void
}) {
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const current = useRef(FIT_PHOTO)
  const [view, setView] = useState(FIT_PHOTO)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ id: number; x: number; y: number; view: PhotoTransform } | null>(null)
  const apply = useCallback((next: PhotoTransform) => {
    if (!stage.current || !image.current) return
    const value = constrainPhoto(
      next,
      { width: image.current.offsetWidth, height: image.current.offsetHeight },
      { width: stage.current.clientWidth, height: stage.current.clientHeight },
    )
    current.current = value
    setView(value)
  }, [])
  const zoom = useCallback(
    (scale: number, point?: { x: number; y: number }) =>
      apply(zoomPhoto(current.current, scale, point)),
    [apply],
  )
  useEffect(() => {
    const viewport = stage.current
    const content = image.current
    const modal = dialog.current
    if (!viewport || !content || !modal) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const box = viewport.getBoundingClientRect()
      const delta =
        event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.height : 1)
      zoom(current.current.scale * Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.002), {
        x: event.clientX - box.left - box.width / 2,
        y: event.clientY - box.top - box.height / 2,
      })
    }
    const keys = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (!['+', '=', '-', '0'].includes(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === '0') apply(FIT_PHOTO)
      else zoom(current.current.scale * (event.key === '-' ? 1 / 1.25 : 1.25))
    }
    const resize = new ResizeObserver(() => apply(current.current))
    resize.observe(viewport)
    resize.observe(content)
    viewport.addEventListener('wheel', wheel, { passive: false })
    modal.addEventListener('keydown', keys)
    return () => {
      resize.disconnect()
      viewport.removeEventListener('wheel', wheel)
      modal.removeEventListener('keydown', keys)
    }
  }, [apply, dialog, zoom])
  return (
    <>
      <div
        ref={stage}
        className="photo-viewer-stage"
        data-zoomed={view.scale > 1}
        data-dragging={dragging}
        onClick={(event) => {
          if (event.target === event.currentTarget && current.current.scale === 1) onClose()
        }}
        onDragStart={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (
            !event.isPrimary ||
            event.button !== 0 ||
            (event.target as HTMLElement).closest('button, a')
          )
            return
          drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            view: current.current,
          }
          if (current.current.scale > 1) {
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            setDragging(true)
          }
        }}
        onPointerMove={(event) => {
          const start = drag.current
          if (!start || start.id !== event.pointerId || start.view.scale === 1) return
          apply({
            ...start.view,
            x: start.view.x + event.clientX - start.x,
            y: start.view.y + event.clientY - start.y,
          })
        }}
        onPointerUp={(event) => {
          const start = drag.current
          if (!start || start.id !== event.pointerId) return
          drag.current = null
          setDragging(false)
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
          if (start.view.scale === 1 && current.current.scale === 1)
            onSwipe(event.clientX - start.x, event.clientY - start.y)
        }}
        onPointerCancel={() => {
          drag.current = null
          setDragging(false)
        }}
        onLostPointerCapture={() => {
          drag.current = null
          setDragging(false)
        }}
      >
        <div
          ref={image}
          className="photo-viewer-image"
          data-testid="photo-zoom-image"
          data-scale={view.scale}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          {children}
        </div>
      </div>
      <div className="photo-viewer-zoom" role="group" aria-label="Image zoom controls">
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out (−)"
          disabled={view.scale <= 1}
          onClick={() => zoom(current.current.scale / 1.25)}
        >
          −
        </button>
        <output aria-label="Image zoom">{Math.round(view.scale * 100)}%</output>
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in (+)"
          disabled={view.scale >= 5}
          onClick={() => zoom(current.current.scale * 1.25)}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Reset zoom"
          title="Fit image (0)"
          onClick={() => apply(FIT_PHOTO)}
        >
          Fit
        </button>
      </div>
    </>
  )
}
