'use client'

export function ProfileFeedStatus({
  state,
  busy,
  error,
  onRetry,
}: {
  state: 'access' | 'encrypted'
  busy: boolean
  error?: string | null
  onRetry: () => void
}) {
  return (
    <div className="mt-4 text-sm" data-testid="profile-feed-status">
      <p role="status">
        {busy
          ? 'Checking access and loading posts…'
          : state === 'access'
            ? 'Access to their posts has not finished syncing.'
            : 'Some content could not be opened on this device. This does not mean their profile is empty.'}
      </p>
      <p className="mt-2 text-gray-600 dark:text-gray-300">
        {state === 'access'
          ? 'Retry to resume the connection. They may need to open Heard to complete it.'
          : 'Retry to load shared history. If it stays unavailable, ask them to open Heard on the device they posted from.'}
      </p>
      {error && (
        <p role="alert" className="mt-2">
          {error}
        </p>
      )}
      <button type="button" disabled={busy} onClick={onRetry} className="mt-2 min-h-11 underline">
        {busy ? 'Loading…' : 'Retry loading posts'}
      </button>
    </div>
  )
}
