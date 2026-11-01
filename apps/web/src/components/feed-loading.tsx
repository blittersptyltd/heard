/**
 * Loading states for feeds. Skeleton post cards hold the shape of the feed while the first posts
 * load (header, photo, text), so it reads as "loading" at a glance and there's nothing to swipe
 * yet. The spinner marks smaller waits, such as older posts loading at the end of the feed.
 * Both announce once through a polite status, and stop animating with reduced motion.
 */

export function FeedSkeleton({
  count = 3,
  label = 'Loading posts…',
}: {
  count?: number
  label?: string
}) {
  return (
    <div role="status" aria-busy="true" data-testid="feed-skeleton" className="feed-skeleton">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton-card" aria-hidden="true">
          <div className="flex items-center gap-3">
            <span className="skeleton-block h-10 w-10 shrink-0 rounded-full" />
            <span className="flex flex-1 flex-col gap-2">
              <span className="skeleton-block h-3.5 w-36 rounded-full" />
              <span className="skeleton-block h-3 w-20 rounded-full" />
            </span>
          </div>
          {/* A photo on the first card, as most feeds open with one. */}
          {i === 0 ? <span className="skeleton-block skeleton-media mt-4" /> : null}
          <span className="mt-4 flex flex-col gap-2">
            <span className="skeleton-block h-3 w-full rounded-full" />
            <span className="skeleton-block h-3 w-11/12 rounded-full" />
            <span className="skeleton-block h-3 w-2/3 rounded-full" />
          </span>
        </div>
      ))}
    </div>
  )
}

export function Spinner({
  label,
  testId = 'spinner',
  size = 'md',
}: {
  /** Read out by screen readers, and shown beside the ring. */
  label: string
  testId?: string
  size?: 'md' | 'lg'
}) {
  return (
    <div role="status" data-testid={testId} className="spinner-row">
      <span className={`spinner ${size === 'lg' ? 'spinner-lg' : ''}`} aria-hidden="true" />
      <span className="spinner-label">{label}</span>
    </div>
  )
}
