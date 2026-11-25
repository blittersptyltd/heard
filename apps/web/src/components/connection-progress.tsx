'use client'

import type { ConnectionProgress } from '@heard/core'

/** Normal setup needs no second action; recovery is shown only when it cannot proceed. */
export function ConnectionProgressStatus({
  progress,
  busy = false,
  onRetry,
}: {
  progress: Pick<ConnectionProgress, 'status' | 'failed' | 'needsConfirmation'>
  busy?: boolean
  onRetry: () => void
}) {
  return (
    <div className="text-sm" data-testid="connection-progress">
      <p role="status">
        {progress.needsConfirmation
          ? 'This older connection needs confirmation to finish sharing your profile feeds.'
          : progress.failed
            ? 'Heard could not finish connecting. We’ll retry automatically.'
            : progress.status === 'requested'
              ? 'Request sent. Waiting for them to accept.'
              : 'Connecting… Heard is finishing setup automatically. They may need to open Heard.'}
      </p>
      {progress.failed || progress.needsConfirmation ? (
        <button type="button" disabled={busy} className="mt-2 min-h-11 underline" onClick={onRetry}>
          {busy ? 'Trying again…' : progress.needsConfirmation ? 'Finish connection' : 'Retry now'}
        </button>
      ) : null}
    </div>
  )
}
