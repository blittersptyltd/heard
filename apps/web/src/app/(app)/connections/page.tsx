'use client'

import Link from 'next/link'
import { localpart } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { PersonRow } from '@/components/person'
import { ConnectionRequests } from '@/components/connection-requests'

export default function ConnectionsPage() {
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  void version
  const requests = heard?.connectionRequests() ?? []
  const people = heard?.connections() ?? []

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
          <ConnectionRequests heard={heard} />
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
