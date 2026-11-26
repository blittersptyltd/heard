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
