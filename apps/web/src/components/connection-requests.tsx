'use client'

import { useState } from 'react'
import type { HeardClient } from '@heard/core'
import { PersonRow } from '@/components/person'

/** People waiting to connect, with accept and decline. Empty renders nothing. */
export function ConnectionRequests({ heard }: { heard: HeardClient | null }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const requests = heard?.connectionRequests() ?? []
  if (requests.length === 0) return null

  async function act(userId: string, action: 'accept' | 'decline'): Promise<void> {
    if (!heard) return
    setBusy(userId)
    setError('')
    try {
      if (action === 'accept') await heard.acceptConnection(userId)
      else await heard.declineConnection(userId)
    } catch {
      setError('Could not update this connection. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <p className="mb-2 text-sm text-gray-500">
        Accepting shares your profile feeds with each other.
      </p>
      {error && <p role="alert">{error}</p>}
      <ul data-testid="requests" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
        {requests.map((r) => (
          <PersonRow
            key={r.userId}
            heard={heard}
            userId={r.userId}
            displayName={r.displayName}
            avatarUrl={r.avatarUrl}
          >
            <button
              type="button"
              disabled={busy === r.userId}
              onClick={() => act(r.userId, 'accept')}
              className="h-10 rounded-lg bg-gray-900 px-4 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
            >
              Accept
            </button>
            <button
              type="button"
              disabled={busy === r.userId}
              onClick={() => act(r.userId, 'decline')}
              className="h-10 rounded-lg border border-gray-300 px-3 text-sm dark:border-gray-700"
            >
              Decline
            </button>
          </PersonRow>
        ))}
      </ul>
    </div>
  )
}
