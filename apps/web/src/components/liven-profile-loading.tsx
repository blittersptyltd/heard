/** Holds the profile layout steady while connection and profile updates finish. */
export function LivenProfileLoading({
  compact = false,
  label = 'Connecting to Liven…',
}: {
  compact?: boolean
  label?: string
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      data-testid="liven-profile-loading"
      className="w-full min-w-0 space-y-4"
    >
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="flex items-center gap-3">
        <span
          className={`skeleton-block shrink-0 rounded-full ${compact ? 'h-6 w-6' : 'h-16 w-16'}`}
        />
        <div className="min-w-0 flex-1 space-y-2">
          <span className="skeleton-block h-4 w-2/3 max-w-64 rounded-full" />
          {!compact && <span className="skeleton-block h-3 w-1/2 max-w-48 rounded-full" />}
        </div>
      </div>
      {!compact && (
        <div aria-hidden="true" className="space-y-3">
          <span className="skeleton-block h-3 w-full rounded-full" />
          <span className="skeleton-block h-3 w-11/12 rounded-full" />
          <span className="skeleton-block h-3 w-3/4 rounded-full" />
        </div>
      )}
    </div>
  )
}
