'use client'

import Link from 'next/link'
import { useEffect } from 'react'
import { localpart, markNotificationsSeen, notifications, notificationsSeenAt } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { PersonRow } from '@/components/person'
import { ConnectionRequests } from '@/components/connection-requests'
import { when } from '@/components/post-list'

export default function NotificationsPage() {
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  void version
  const list = heard ? notifications(heard.matrix) : []
  const seenAt = heard ? notificationsSeenAt(heard.matrix) : 0
  const requests = heard?.connectionRequests().length ?? 0

  useEffect(() => {
    if (!heard) return
    const timer = setTimeout(() => markNotificationsSeen(heard.matrix).catch(() => undefined), 1500)
    return () => clearTimeout(timer)
  }, [heard])

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col p-6 lg:p-8">
      <Link href="/home" className="mb-4 -ml-2 self-start text-sm text-gray-500">
        ← Home
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
      {requests > 0 ? (
        <section className="mt-6">
          <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">
            Wants to connect ({requests})
          </h2>
          <ConnectionRequests heard={heard} />
        </section>
      ) : null}
      {list.length === 0 && requests === 0 ? (
        <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">
          Nothing yet. Connection requests, comments, reactions and mentions land here.
        </p>
      ) : (
        <ul
          data-testid="notifications"
          className="mt-4 divide-y divide-gray-200 dark:divide-gray-800"
        >
          {list.map((n) => {
            const room = heard?.matrix.getRoom(n.roomId)
            const member = room?.getMember(n.from)
            const label =
              n.kind === 'comment'
                ? 'commented'
                : n.kind === 'reaction'
                  ? `reacted ${n.body}`
                  : 'mentioned you'
            return (
              <PersonRow
                key={n.eventId}
                heard={heard}
                userId={n.from}
                displayName={`${member?.name ?? localpart(n.from)} ${label}`}
                avatarUrl={member?.getMxcAvatarUrl() ?? null}
              >
                <span className="text-xs text-gray-500 dark:text-gray-400">{when(n.ts)}</span>
                {n.ts > seenAt ? (
                  <span aria-label="new" className="h-2 w-2 rounded-full bg-blue-600" />
                ) : null}
              </PersonRow>
            )
          })}
        </ul>
      )}
    </main>
  )
}
