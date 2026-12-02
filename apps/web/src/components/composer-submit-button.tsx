/** Shared submit action for messages and posts; the arrow stays visible throughout uploads. */
export function ComposerSubmitButton({
  type = 'submit',
  onClick,
  id,
  label,
  busyLabel,
  busy,
  disabled,
  className = '',
  describedBy,
}: {
  type?: 'button' | 'submit'
  id?: string
  onClick?: () => void
  label: string
  busyLabel: string
  busy: boolean
  disabled: boolean
  className?: string
  describedBy?: string
}) {
  return (
    <button
      type={type}
      id={id}
      onClick={onClick}
      aria-label={busy ? busyLabel : label}
      title={busy ? busyLabel : label}
      aria-busy={busy}
      aria-describedby={describedBy}
      disabled={busy || disabled}
      className={`composer-submit heard-glass-action relative shrink-0 disabled:opacity-60 ${className}`}
    >
      <svg
        className="composer-submit-arrow"
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 19V5m-6 6 6-6 6 6" />
      </svg>
      {busy && (
        <svg
          className="composer-submit-progress"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        >
          <rect x="1" y="1" rx="999" pathLength="100" />
        </svg>
      )}
    </button>
  )
}
