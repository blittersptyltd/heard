'use client'

import Link from 'next/link'
import { useState } from 'react'
import { localpart } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { PersonRow } from '@/components/person'

export default function ConnectionsPage() {
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  const [busy, setBusy] = useState<string | null>(null)
  void version
  const requests = heard?.connectionRequests() ?? []
  const people = heard?.connections() ?? []

  async function act(userId: string, action: 'accept' | 'decline'): Promise<void> {
    if (!heard) return
    setBusy(userId)
    try {
      if (action === 'accept') await heard.acceptConnection(userId)
      else await heard.declineConnection(userId)
    } finally {
      setBusy(null)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col p-6 lg:p-8">
      <Link href="/home" className="mb-4 -ml-2 self-start text-sm text-gray-500">
        ← Home
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">People</h1>

      <section className="mt-6">
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">
          Requests ({requests.length})
        </h2>
        {requests.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No one is waiting.</p>
        ) : (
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
        )}
      </section>

      <section className="mt-8">
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">
          Connected ({people.length})
        </h2>
        {people.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            Share your link to connect with family and friends.
          </p>
        ) : (
          <ul
            data-testid="connections"
            className="mt-2 divide-y divide-gray-200 dark:divide-gray-800"
          >
            {people.map((p) => (
              <PersonRow
                key={p.userId}
                heard={heard}
                userId={p.userId}
                displayName={p.displayName}
                avatarUrl={p.avatarUrl}
              >
                <Link href={`/u/${localpart(p.userId)}`} className="text-sm underline">
                  View
                </Link>
              </PersonRow>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
