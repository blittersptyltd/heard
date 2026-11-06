'use client'

import { ProfileRelationships, RelationshipList } from '@/components/profile-relationships'
import { InviteDialog } from '@/components/invite-dialog'
import { useState } from 'react'
import { localpart, followedPeople, followPublic, unfollowPublic } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { PersonProfileCard } from '@/components/people-card'
import { SettingsShell } from '@/components/settings-shell'
import { ConnectionRequests } from '@/components/connection-requests'

export default function ConnectionsPage() {
  const [inviteOpen, setInviteOpen] = useState(false)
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
      title="Connections"
      active="/connections"
      intro="Connections share their profile feeds with each other. Herds and messages stay separate."
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-gray-500">Manage who you follow and share private posts with.</p>
        <button
          type="button"
          onClick={() => setInviteOpen(true)}
          data-testid="invites-link"
          className="heard-glass-action inline-flex min-h-11 items-center justify-center px-5 py-2 text-sm font-medium"
        >
          Invite someone
        </button>
      </div>

      <InviteDialog heard={heard} open={inviteOpen} onClose={() => setInviteOpen(false)} />
      {heard && <ProfileRelationships heard={heard} userId={heard.userId} settings />}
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
                    href={`/u/${localpart(person.userId)}`}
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
              <div data-testid="connections" className="max-w-2xl">
                <RelationshipList
                  heard={heard}
                  people={people.map((person) => ({
                    userId: person.userId,
                    name: person.displayName || localpart(person.userId),
                    avatarUrl: person.avatarUrl ?? null,
                  }))}
                  following={new Set(followedPeople(heard.matrix).map((person) => person.userId))}
                  onFollow={async (id, follow) => {
                    if (follow) await followPublic(heard.matrix, id)
                    else await unfollowPublic(heard.matrix, id)
                  }}
                  onDisconnect={async (id) => {
                    await heard.disconnectConnection(id)
                    setNotice('Disconnected.')
                  }}
                />
                {people
                  .filter((person) => !person.theirProfileRoomId || !person.inOurProfile)
                  .map((person) => (
                    <div
                      key={person.userId}
                      className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
                    >
                      <span>
                        Finish sharing feeds with {person.displayName || localpart(person.userId)}
                      </span>
                      <button
                        className="min-h-11 underline"
                        disabled={busy !== null}
                        onClick={async () => {
                          setBusy(person.userId)
                          try {
                            await heard.requestConnection(person.userId)
                            await heard.acceptPendingProfileInvites()
                            setNotice('Feed sharing requested.')
                          } catch {
                            setNotice('Could not finish connecting. Try again.')
                          } finally {
                            setBusy(null)
                          }
                        }}
                      >
                        Share feeds
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </section>
        </>
      )}
    </SettingsShell>
  )
}
