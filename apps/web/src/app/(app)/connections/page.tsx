'use client'

import Link from 'next/link'
import { useState } from 'react'
import { localpart } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { PersonProfileCard } from '@/components/people-card'
import { SettingsShell } from '@/components/settings-shell'
import { ConnectionRequests } from '@/components/connection-requests'

export default function ConnectionsPage() {
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  void version
  const requests = heard?.connectionRequests() ?? []
  const pending = heard?.pendingConnections() ?? []
  const pendingIds = new Set(pending.map((person) => person.userId))
  const people = (heard?.connections() ?? []).filter((person) => !pendingIds.has(person.userId))

  return (
    <SettingsShell
      heard={heard}
      title="People"
      intro="Connections share their profile feeds with each other. Private groups and messages stay separate."
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-gray-500">Your people, in one place.</p>
        <Link
          href="/invites"
          data-testid="invites-link"
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-gray-900 px-5 py-2 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
        >
          Invite someone
        </Link>
      </div>

      {notice && (
        <p role="status" className="mt-3 text-sm">
          {notice}
        </p>
      )}

      {!heard && <p role="status">Loading people…</p>}
      {heard && (
        <>
          <section id="requests">
            <h2 className="text-lg font-semibold">Requests ({requests.length})</h2>
            {requests.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No one is waiting.</p>
            ) : (
              <ConnectionRequests heard={heard} cards />
            )}
          </section>

          {pending.length > 0 && (
            <section id="connecting">
              <h2 className="text-lg font-semibold">Connecting ({pending.length})</h2>
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                You accepted. Their profile will appear under Connected when they join.
              </p>
              <ul data-testid="pending-connections" className="people-grid mt-4">
                {pending.map((person) => (
                  <PersonProfileCard
                    key={person.userId}
                    heard={heard}
                    userId={person.userId}
                    displayName={person.displayName}
                    avatarUrl={person.avatarUrl}
                  >
                    <span className="inline-flex min-h-11 items-center text-sm text-gray-500 dark:text-gray-400">
                      Waiting for {person.displayName?.split(' ')[0] || localpart(person.userId)}
                    </span>
                    <button
                      type="button"
                      className="inline-flex min-h-11 items-center justify-center rounded-full border border-gray-300 px-4 py-2 text-sm dark:border-gray-700"
                      disabled={busy === person.userId}
                      onClick={async () => {
                        setBusy(person.userId)
                        try {
                          await heard.requestConnection(person.userId)
                          await heard.acceptPendingProfileInvites()
                          setNotice('Connection status refreshed.')
                        } catch {
                          setNotice('Still waiting for the other account to join.')
                        } finally {
                          setBusy(null)
                        }
                      }}
                    >
                      Check again
                    </button>
                  </PersonProfileCard>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h2 className="text-lg font-semibold">Connected ({people.length})</h2>
            {people.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                Share your link to connect with family and friends.
              </p>
            ) : (
              <ul data-testid="connections" className="people-grid mt-4">
                {people.map((p) => (
                  <PersonProfileCard
                    key={p.userId}
                    heard={heard}
                    userId={p.userId}
                    displayName={p.displayName}
                    avatarUrl={p.avatarUrl}
                    roomId={p.theirProfileRoomId}
                  >
                    {(!p.theirProfileRoomId || !p.inOurProfile) && heard && (
                      <button
                        className="inline-flex min-h-11 items-center justify-center rounded-full border border-gray-300 px-4 py-2 text-sm dark:border-gray-700"
                        disabled={busy === p.userId}
                        onClick={async () => {
                          setBusy(p.userId)
                          try {
                            await heard.requestConnection(p.userId)
                            await heard.acceptPendingProfileInvites()
                            setNotice(
                              'Feed sharing requested. The other person may need to accept or open heard to finish connecting.',
                            )
                          } catch {
                            setNotice('Could not finish connecting. Try again.')
                          } finally {
                            setBusy(null)
                          }
                        }}
                      >
                        Share feeds
                      </button>
                    )}
                    <Link
                      href={`/u/${localpart(p.userId)}`}
                      className="inline-flex min-h-11 items-center justify-center rounded-full border border-gray-300 px-4 py-2 text-sm dark:border-gray-700"
                    >
                      View profile
                    </Link>
                  </PersonProfileCard>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </SettingsShell>
  )
}
