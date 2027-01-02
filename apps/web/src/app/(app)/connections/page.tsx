'use client'
import { FeedBlocks } from '@/components/post-account-tools'

import Link from 'next/link'
import { ProfileRelationships, RelationshipList } from '@/components/profile-relationships'
import type { InviteReceipt } from '@/lib/client/invites-api'
import { PendingInvitations } from '@/components/pending-invitations'
import { InviteDialog } from '@/components/invite-dialog'
import { useEffect, useState } from 'react'
import {
  localpart,
  followedPeople,
  followPublic,
  unfollowPublic,
  retryConnectionSync,
} from '@heard/core'
import { useHeard, useConnectionProgress } from '@/lib/client/use-heard'
import { SettingsSection } from '@/components/workspace-layout'
import { SettingsShell } from '@/components/settings-shell'
import { ConnectionProgressStatus } from '@/components/connection-progress'
import { ConnectionRequests } from '@/components/connection-requests'

export default function ConnectionsPage() {
  const [sent, setSent] = useState<{ version: number; receipt?: InviteReceipt }>({ version: 0 })
  const [inviteOpen, setInviteOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const { heard } = useHeard()
  const requests = heard?.connectionRequests() ?? []
  const progress = useConnectionProgress(heard)
  const complete = (heard?.connections() ?? []).filter(
    (person) => person.theirProfileRoomId && person.inOurProfile,
  )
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
      intro="Connections share their profile feeds with each other. Communities and messages stay separate."
    >
      <SettingsSection
        title="Your network"
        description="Manage who you follow and share private posts with."
        action={
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            data-testid="invites-link"
            className="heard-glass-action inline-flex min-h-11 items-center justify-center px-5 py-2 text-sm font-medium"
          >
            Invite someone
          </button>
        }
      >
        <InviteDialog
          heard={heard}
          open={inviteOpen}
          onClose={() => setInviteOpen(false)}
          onSent={(receipt) => {
            setInviteOpen(false)
            setSent((prev) => ({ version: prev.version + 1, receipt }))
          }}
        />
        {heard && <FeedBlocks heard={heard} />}
        {heard && <ProfileRelationships heard={heard} userId={heard.userId} settings />}
      </SettingsSection>
      {heard && (
        <PendingInvitations
          key={heard.userId + sent.version}
          heard={heard}
          receipt={sent.receipt}
        />
      )}
      {notice && (
        <p role="status" className="mt-3 text-sm">
          {notice}
        </p>
      )}

      {!heard && <p role="status">Loading people…</p>}
      {heard && (
        <>
          <SettingsSection id="requests" title={`Requests (${requests.length})`}>
            {requests.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">No one is waiting.</p>
            ) : (
              <ConnectionRequests heard={heard} cards />
            )}
          </SettingsSection>

          {progress.length > 0 && (
            <SettingsSection id="connecting" title={`Pending (${progress.length})`}>
              <ul data-testid="pending-connections" className="mt-4 divide-y divide-gray-500/20">
                {progress.map((person) => (
                  <li
                    key={person.userId}
                    className="flex flex-wrap items-center justify-between gap-3 py-4"
                  >
                    <div className="min-w-0 flex-1 basis-64">
                      <Link
                        className="font-medium underline"
                        href={`/u/${localpart(person.userId)}`}
                      >
                        {person.displayName || localpart(person.userId)}
                      </Link>
                      <ConnectionProgressStatus
                        progress={person}
                        busy={busy === person.userId}
                        onRetry={async () => {
                          setBusy(person.userId)
                          try {
                            if (person.needsConfirmation)
                              await heard.requestConnection(person.userId)
                            await retryConnectionSync(heard.matrix)
                            setNotice('Connection sync resumed.')
                          } catch {
                            setNotice('Could not sync connections. Heard will retry automatically.')
                          } finally {
                            setBusy(null)
                          }
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="min-h-11 rounded-full border px-4 text-sm"
                      disabled={busy !== null}
                      onClick={async () => {
                        if (
                          !window.confirm(
                            `Cancel the connection with ${person.displayName || localpart(person.userId)}?`,
                          )
                        )
                          return
                        setBusy(person.userId)
                        try {
                          await heard.disconnectConnection(person.userId)
                          setNotice('Connection cancelled.')
                        } catch {
                          setNotice('Could not cancel the connection. Try again.')
                        } finally {
                          setBusy(null)
                        }
                      }}
                    >
                      Cancel connection
                    </button>
                  </li>
                ))}
              </ul>
            </SettingsSection>
          )}

          <SettingsSection title={`Connected (${complete.length})`}>
            {complete.length === 0 ? (
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                {progress.length
                  ? 'Your pending connections are listed above.'
                  : 'Share your link to connect with family and friends.'}
              </p>
            ) : (
              <div data-testid="connections" className="w-full">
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
          </SettingsSection>
        </>
      )}
    </SettingsShell>
  )
}
