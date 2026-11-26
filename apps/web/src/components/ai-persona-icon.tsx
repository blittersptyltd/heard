import type { ReactNode } from 'react'

/** Shared AI identity mark used in Messages and profile headings. */
export function AiPersonaIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      role="img"
      aria-label="AI persona"
      className={className}
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="4" y="7" width="16" height="13" rx="4" />
      <path d="M12 7V3m-2 0h4M1 12v4m22-4v4M9 16h6" />
      <circle cx="9" cy="12" r=".7" fill="currentColor" />
      <circle cx="15" cy="12" r=".7" fill="currentColor" />
    </svg>
  )
}

/** Overlaps the photo without adding width or a line to the person's name. */
export function AiAvatarIndicator({
  children,
  small = false,
}: {
  children: ReactNode
  small?: boolean
}) {
  return (
    <span className="relative inline-flex shrink-0 self-start" data-testid="ai-avatar">
      {children}
      <span
        className={`pointer-events-none absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full border border-white bg-violet-100 text-violet-800 dark:border-gray-950 dark:bg-violet-950 dark:text-violet-200 ${small ? 'h-4 w-4' : 'h-6 w-6'}`}
      >
        <AiPersonaIcon className={small ? 'h-3 w-3' : 'h-4 w-4'} />
      </span>
    </span>
  )
}
