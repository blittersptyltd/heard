import type { Attachment } from '@heard/core'

/** GIFs need their animated original; stills upgrade when the preview would be enlarged. */
export function needsOriginalImage(
  attachment: Attachment,
  box: { width: number; height: number; dpr: number },
  fit: 'cover' | 'contain',
): boolean {
  if (attachment.info.mimetype === 'image/gif') return true
  const preview = attachment.thumbnail?.info
  if (!preview || box.width <= 0 || box.height <= 0) return false
  if (!preview.w || !preview.h) return true
  const original = attachment.info
  if (original.w && original.h && original.w <= preview.w && original.h <= preview.h) return false
  const scale = (fit === 'contain' ? Math.min : Math.max)(
    box.width / preview.w,
    box.height / preview.h,
  )
  return scale * Math.max(1, box.dpr) > 1.05
}
