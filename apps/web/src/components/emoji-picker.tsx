'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  EMOJI_CATEGORIES,
  insertAtSelection,
  readRecentEmoji,
  rememberEmoji,
} from '@/lib/client/emoji'

type TextField = HTMLInputElement | HTMLTextAreaElement

/**
 * A quiet "Add emoji" button with a small popover. Picking an emoji replaces the field's selection
 * (or inserts at the cursor), closes the popover and puts focus back in the field. The popover
 * closes on Escape or a tap outside. Phones keep their keyboard's own emoji too.
 */
export function EmojiPicker({
  target,
  value,
  onChange,
  disabled,
  maxLength,
  placement = 'above',
  align = 'end',
  className = '',
  defaultOpen = false,
}: {
  target: RefObject<TextField | null>
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  maxLength?: number
  placement?: 'above' | 'below'
  align?: 'start' | 'end'
  className?: string
  /** Starts open (Storybook). */
  defaultOpen?: boolean
}) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(defaultOpen)
  const [category, setCategory] = useState(EMOJI_CATEGORIES[0]!.id)
  const [recent, setRecent] = useState<string[]>([])
  // The field's selection when the picker opened (focus moves to the picker meanwhile).
  const selection = useRef<{ start: number | null; end: number | null }>({ start: null, end: null })

  // The popover is fixed to the viewport, so composer cards, sheets and dialogs that clip their
  // overflow never cut it off. It opens on the preferred side when it fits, otherwise on the side
  // with more room, and is kept 8px inside the screen (the visual viewport on phones).
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  function close() {
    setOpen(false)
    setPosition(null)
  }
  useLayoutEffect(() => {
    if (!open) return
    function place() {
      const anchor = button.current?.getBoundingClientRect()
      const box = panel.current
      if (!anchor || !box) return
      const margin = 8
      const viewWidth = window.visualViewport?.width ?? window.innerWidth
      const viewHeight = window.visualViewport?.height ?? window.innerHeight
      const width = box.offsetWidth
      const height = box.offsetHeight
      const below = viewHeight - anchor.bottom - margin
      const above = anchor.top - margin
      const fitsPreferred = (placement === 'below' ? below : above) >= height + margin
      const down = fitsPreferred ? placement === 'below' : below >= above
      const top = down ? anchor.bottom + margin : anchor.top - margin - height
      const left = align === 'end' ? anchor.right - width : anchor.left
      setPosition({
        top: Math.max(margin, Math.min(top, viewHeight - margin - height)),
        left: Math.max(margin, Math.min(left, viewWidth - margin - width)),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [open, placement, align])

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) close()
    }
    // Escape closes only the picker (not a surrounding dialog or editor), wherever focus is.
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      const inPanel = panel.current?.contains(document.activeElement)
      close()
      if (inPanel) button.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])

  function toggle() {
    if (open) {
      close()
      return
    }
    const field = target.current
    selection.current = {
      start: field?.selectionStart ?? null,
      end: field?.selectionEnd ?? null,
    }
    setRecent(readRecentEmoji())
    setOpen(true)
    requestAnimationFrame(() =>
      panel.current?.querySelector<HTMLButtonElement>('[data-emoji]')?.focus(),
    )
  }

  function pick(emoji: string) {
    const field = target.current
    const result = insertAtSelection(
      value,
      selection.current.start,
      selection.current.end,
      emoji,
      maxLength,
    )
    close()
    if (!result) {
      field?.focus()
      return
    }
    setRecent(rememberEmoji(emoji))
    onChange(result.value)
    requestAnimationFrame(() => {
      field?.focus({ preventScroll: true })
      field?.setSelectionRange(result.cursor, result.cursor)
    })
  }

  const current = EMOJI_CATEGORIES.find((c) => c.id === category) ?? EMOJI_CATEGORIES[0]!
  const grid = (label: string, emoji: readonly string[]) => (
    <div role="group" aria-label={label} className="grid grid-cols-7 gap-0.5">
      {emoji.map((item) => (
        <button
          key={item}
          type="button"
          data-emoji={item}
          onClick={() => pick(item)}
          className="flex h-10 w-10 items-center justify-center rounded-lg text-2xl leading-none hover:bg-gray-100 focus-visible:bg-gray-100 focus-visible:outline-2 dark:hover:bg-gray-800 dark:focus-visible:bg-gray-800"
        >
          {item}
        </button>
      ))}
    </div>
  )

  return (
    <div ref={root} className={`relative shrink-0 ${className}`}>
      <button
        ref={button}
        type="button"
        aria-label="Add emoji"
        title="Add emoji"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        // Keep the field's selection while tapping the button on desktop.
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        data-testid="emoji-button"
        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
      >
        <svg
          aria-hidden="true"
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
          <path d="M9 9.5h.01M15 9.5h.01" strokeWidth="2.6" />
        </svg>
      </button>
      {open ? (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Emoji"
          data-testid="emoji-picker"
          style={{
            position: 'fixed',
            top: position?.top ?? 0,
            left: position?.left ?? 0,
            visibility: position ? 'visible' : 'hidden',
          }}
          className="z-50 w-[19.5rem] max-w-[calc(100vw-1rem)] rounded-2xl border border-gray-200 bg-white p-2 text-gray-900 shadow-lg dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
        >
          <div
            role="tablist"
            aria-label="Emoji categories"
            className="mb-2 flex gap-0.5 border-b border-gray-200 pb-2 dark:border-gray-700"
          >
            {EMOJI_CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={c.id === current.id}
                aria-label={c.label}
                title={c.label}
                onClick={() => setCategory(c.id)}
                className={`flex h-10 w-10 items-center justify-center rounded-lg text-xl leading-none ${c.id === current.id ? 'bg-gray-100 dark:bg-gray-800' : 'opacity-70 hover:opacity-100'}`}
              >
                {c.icon}
              </button>
            ))}
          </div>
          <div className="max-h-[min(15rem,40dvh)] space-y-2 overflow-y-auto overscroll-contain">
            {recent.length > 0 ? (
              <>
                <p className="px-1 text-xs font-medium text-gray-500 dark:text-gray-400">Recent</p>
                {grid('Recent', recent)}
              </>
            ) : null}
            <p className="px-1 text-xs font-medium text-gray-500 dark:text-gray-400">
              {current.label}
            </p>
            {grid(current.label, current.emoji)}
          </div>
        </div>
      ) : null}
    </div>
  )
}
