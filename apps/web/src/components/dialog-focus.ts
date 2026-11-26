import type { HTMLAttributes } from 'react'

// Opening a modal and restoring focus are not keyboard navigation. Safari can
// still draw focus-visible rings then; show them once the user navigates by key.
export const dialogFocusIndicators = {
  'data-pointer-focus': '',
  onPointerDownCapture(event) {
    event.currentTarget.dataset.pointerFocus = ''
  },
  onKeyDownCapture(event) {
    if (event.key === 'Tab' || event.key.startsWith('Arrow')) {
      delete event.currentTarget.dataset.pointerFocus
    }
  },
} satisfies HTMLAttributes<HTMLDialogElement> & { 'data-pointer-focus': string }
