import type { Attachment } from '@heard/core'

/** Use the original only when the preview would be enlarged in physical screen pixels. */
export function needsOriginalImage(
  attachment: Attachment,
  box: { width: number; height: number; dpr: number },
  fit: 'cover' | 'contain',
): boolean {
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
