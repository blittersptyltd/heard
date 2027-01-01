'use client'

import { CloseIconButton } from './close-icon-button'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { dialogFocusIndicators } from './dialog-focus'

/** The same card action and accessible composer surface for profiles and groups. */
export function CreatePostDialog({
  context,
  title = 'Create a post',
  children,
  label = 'Create a post',
  triggerLabel,
  triggerClassName = 'inline-flex min-h-11 w-full items-center justify-center rounded-full border border-gray-400/40 px-4 text-sm',
  testId = 'create-post',
  openRequested = false,
  hideTrigger = false,
  onRequestClose,
  className = '',
  initialFocus = 'textarea',
  closeDisabled = false,
}: {
  context: string
  title?: string
  children: (close: () => void) => ReactNode
  /** What the trigger shows. Defaults to "Create a post". */
  label?: ReactNode
  /** Accessible name when the label is not plain text. */
  triggerLabel?: string
  triggerClassName?: string
  testId?: string
  /** Open from a profile navigation action, alongside the normal card trigger. */
  hideTrigger?: boolean
  openRequested?: boolean
  onRequestClose?: () => void
  className?: string
  initialFocus?: 'textarea' | 'input' | 'input:checked'
  closeDisabled?: boolean
}) {
  const titleId = useId()
  const contextId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [localOpen, setOpen] = useState(false)
  const open = localOpen || openRequested
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (!open) {
      element.close()
      return
    }
    // Mobile keyboards shrink the visual viewport without always changing CSS viewport units.
    const viewport = window.visualViewport
    const resize = () => {
      const height = viewport?.height ?? innerHeight
      const top = viewport?.offsetTop ?? 0
      const layoutHeight = document.documentElement.clientHeight
      element.style.setProperty('--composer-height', `${height}px`)
      element.style.setProperty('--composer-top', `${top}px`)
      element.style.setProperty(
        '--composer-bottom',
        `${Math.max(0, layoutHeight - top - height)}px`,
      )
    }
    resize()
    element.dataset.pointerFocus = ''
    element.showModal()
    element.querySelector<HTMLElement>(initialFocus)?.focus()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
    }
  }, [open, initialFocus])
  const close = () => {
    if (closeDisabled) return
    setOpen(false)
    if (openRequested) onRequestClose?.()
  }
  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          data-testid={testId}
          className={triggerClassName}
          aria-haspopup="dialog"
          aria-label={triggerLabel}
          onClick={() => setOpen(true)}
        >
          {label}
        </button>
      )}
      <dialog
        {...dialogFocusIndicators}
        ref={dialog}
        className={`post-composer-dialog post-editor-dialog ${className}`}
        aria-labelledby={titleId}
        aria-describedby={contextId}
        onKeyDown={(event) => event.stopPropagation()}
        onClose={(event) => event.stopPropagation()}
        onCancel={(event) => {
          event.stopPropagation()
          // React owns the open state. A queued native close event can arrive after a quick reopen.
          event.preventDefault()
          close()
        }}
      >
        <div className="post-editor-heading flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-semibold">
              {title}
            </h2>
            <p id={contextId} className="mt-1 break-words text-sm text-gray-500">
              {context}
            </p>
          </div>
          <CloseIconButton onClick={close} disabled={closeDisabled} />
        </div>
        {open && children(close)}
      </dialog>
    </>
  )
}
