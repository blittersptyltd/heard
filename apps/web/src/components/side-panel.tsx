'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { useFeedSwipe } from '@/lib/client/feed-swipe'

/**
 * A modal panel from the left (the You panel and herd details). A native modal dialog, so focus
 * stays inside and Esc closes it; the scrim and a swipe left close it too. Focus returns to the
 * control that opened it.
 */
export function SidePanel({
  open,
  title,
  onClose,
  testId,
  children,
}: {
  open: boolean
  title: string
  onClose: () => void
  testId?: string
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const swipe = useFeedSwipe({
    enabled: open,
    insideDialog: true,
    onSwipe: (direction) => {
      if (direction === 'left') onClose()
    },
  })
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])
  return (
    <dialog
      ref={dialog}
      className="side-panel"
      aria-labelledby={titleId}
      data-testid={testId}
      // On the dialog, not the sheet: a swipe left anywhere (sheet or scrim) closes it.
      {...swipe}
      onClose={onClose}
      onClick={(event) => {
        // A click on the dialog element itself is the scrim (::backdrop), outside the sheet.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="side-panel-sheet">
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            className="min-h-11 rounded-full border border-gray-400/40 px-4 text-sm"
            onClick={onClose}
          >
            Close
          </button>
        </div>
        {open && children}
      </div>
    </dialog>
  )
}
