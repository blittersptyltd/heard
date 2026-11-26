import type { ComponentProps } from 'react'

/** A small close glyph with the same full-size tap target in post and photo focus. */
export function CloseIconButton({ className = '', ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      aria-label="Close"
      className={`message-action min-h-11 min-w-11 ${className}`}
      {...props}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="m6 6 12 12M6 18 18 6" />
      </svg>
    </button>
  )
}
