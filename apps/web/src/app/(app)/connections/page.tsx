'use client'

import { ProfileRelationships, RelationshipList } from '@/components/profile-relationships'
import { InviteDialog } from '@/components/invite-dialog'
import { useEffect, useState } from 'react'
import {
  localpart,
  followedPeople,
  followPublic,
  unfollowPublic,
  looksLikeProfileRoomOf,
} from '@heard/core'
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

  const complete = people.filter((person) => person.theirProfileRoomId && person.inOurProfile)
  const incomplete = people.filter((person) => !person.theirProfileRoomId || !person.inOurProfile)
  useEffect(() => {
    if (!heard) return
    // This only reconciles requests already recorded as approved; it never creates new consent.
    const reconcile = () => {
      void heard
        .acceptPendingProfileInvites()
        .catch(() => setNotice('Could not sync connection invitations. Please try again shortly.'))
    }
    reconcile()
    const timer = setInterval(reconcile, 30_000)
    return () => clearInterval(timer)
  }, [heard])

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
            <h2 className="text-lg font-semibold">Connected ({complete.length})</h2>
            {complete.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                {incomplete.length || pending.length
                  ? 'Your pending connections are listed below or under Connecting.'
                  : 'Share your link to connect with family and friends.'}
              </p>
            ) : (
              <div data-testid="connections" className="max-w-2xl">
                <RelationshipList
                  heard={heard}
                  people={complete.map((person) => ({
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
              </div>
            )}
          </section>
          {incomplete.length > 0 && (
            <section>
              <h2 className="text-lg font-semibold">
                Completing connections ({incomplete.length})
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Approved invitations sync automatically. Private agents are managed in Agents.
              </p>
              <ul className="mt-3 divide-y divide-gray-500/20">
                {incomplete.map((person) => {
                  const waiting = heard.matrix
                    .getRooms()
                    .some(
                      (room) =>
                        looksLikeProfileRoomOf(room, person.userId) &&
                        room.getMyMembership() === 'knock',
                    )
                  return (
                    <li
                      key={person.userId}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">
                          {person.displayName || localpart(person.userId)}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {waiting
                            ? 'Waiting for them to accept your request.'
                            : !person.inOurProfile
                              ? 'Your permission is needed to share your private posts.'
                              : 'Access to their private posts has not been confirmed.'}
                        </p>
                      </div>
                      {!waiting && (
                        <button
                          className="min-h-11 rounded-full border px-4 text-sm"
                          disabled={busy !== null}
                          onClick={async () => {
                            setBusy(person.userId)
                            try {
                              await heard.requestConnection(person.userId)
                              await heard.acceptPendingProfileInvites()
                              setNotice(
                                'Connection requested. Approved invitations will sync automatically.',
                              )
                            } catch {
                              setNotice('Could not complete this connection. Please try again.')
                            } finally {
                              setBusy(null)
                            }
                          }}
                        >
                          {person.inOurProfile ? 'Request feed access' : 'Share my private posts'}
                        </button>
                      )}
                      <button
                        className="min-h-11 rounded-full border px-4 text-sm"
                        disabled={busy !== null}
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `Disconnect from ${person.displayName || localpart(person.userId)}? This ends private feed access and removes your direct chat from the chat list.`,
                            )
                          )
                            return
                          setBusy(person.userId)
                          try {
                            await heard.disconnectConnection(person.userId)
                            setNotice('Disconnected.')
                          } catch {
                            setNotice('Could not disconnect. Please try again.')
                          } finally {
                            setBusy(null)
                          }
                        }}
                      >
                        Disconnect
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </SettingsShell>
  )
}
