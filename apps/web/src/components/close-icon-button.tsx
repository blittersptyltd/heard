import Link from 'next/link'
import type { ComponentProps } from 'react'

const closeStyle = 'message-action min-h-11 min-w-11'

function CloseIcon() {
  return (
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
  )
}

export function CloseIconLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} aria-label={label} className={closeStyle}>
      <CloseIcon />
    </Link>
  )
}

export function CloseIconButton({ className = '', ...props }: ComponentProps<'button'>) {
  return (
    <button type="button" aria-label="Close" className={`${closeStyle} ${className}`} {...props}>
      <CloseIcon />
    </button>
  )
}
