'use client'

import { useRef, useState, type ClipboardEvent, type DragEvent } from 'react'

export type AttachKind = 'image' | 'media'

/** Whether a file is something this composer can attach: photos, or photos and videos. */
export function attachable(file: File, kind: AttachKind): boolean {
  return file.type.startsWith('image/') || (kind === 'media' && file.type.startsWith('video/'))
}

/** Splits dropped or pasted files into ones this composer can attach and the rest. */
export function splitAttachable(
  files: File[],
  kind: AttachKind,
): { accepted: File[]; rejected: File[] } {
  const accepted: File[] = []
  const rejected: File[] = []
  for (const file of files) (attachable(file, kind) ? accepted : rejected).push(file)
  return { accepted, rejected }
}

export function rejectedFilesMessage(kind: AttachKind): string {
  return kind === 'media'
    ? 'Only photos and videos can be attached.'
    : 'Only photos can be attached here.'
}

function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/**
 * Drag-and-drop of files onto a composer. Hands the dropped files to the same handler as the
 * attach button; ignores text and link drags so they keep the browser's default behaviour.
 */
export function useFileDrop({
  disabled = false,
  onFiles,
}: {
  disabled?: boolean
  onFiles: (files: File[]) => void
}): {
  dragging: boolean
  dropProps: {
    onDragEnter: (event: DragEvent) => void
    onDragOver: (event: DragEvent) => void
    onDragLeave: (event: DragEvent) => void
    onDrop: (event: DragEvent) => void
  }
} {
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  return {
    dragging: dragging && !disabled,
    dropProps: {
      onDragEnter: (event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current += 1
        setDragging(true)
      },
      onDragOver: (event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
      },
      onDragLeave: (event) => {
        if (!carriesFiles(event)) return
        depth.current = Math.max(0, depth.current - 1)
        if (!depth.current) setDragging(false)
      },
      onDrop: (event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setDragging(false)
        const files = Array.from(event.dataTransfer.files)
        if (!disabled && files.length) onFiles(files)
      },
    },
  }
}

/** Pasted images (screenshots, copied photos). Text pastes keep the default behaviour. */
export function pastedImages(event: ClipboardEvent): File[] {
  const images = Array.from(event.clipboardData.files).filter((file) =>
    file.type.startsWith('image/'),
  )
  if (images.length) event.preventDefault()
  return images
}
