'use client'

import { SettingsShell } from '@/components/settings-shell'
import { useEffect } from 'react'
import {
  heardGroupState,
  connectionActivity,
  roomPosts,
  localpart,
  markNotificationsSeen,
  notifications,
  notificationsSeenAt,
} from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { PersonRow } from '@/components/person'
import { when } from '@/components/post-list'

export default function NotificationsPage() {
  const { heard } = useHeard()
  const version = useRoomsVersion(heard)
  void version
  const list = heard ? notifications(heard.matrix) : []
  const seenAt = heard ? notificationsSeenAt(heard.matrix) : 0
  const connections = heard ? connectionActivity(heard.matrix) : []

  useEffect(() => {
    if (!heard) return
    const timer = setTimeout(() => markNotificationsSeen(heard.matrix).catch(() => undefined), 1500)
    return () => clearTimeout(timer)
  }, [heard])

  return (
    <SettingsShell
      heard={heard}
      title="Activity"
      intro="Comments, reactions, mentions and connection requests."
    >
      {connections.length > 0 && (
        <section>
          <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Connections</h2>
          <ul
            data-testid="connection-activity"
            className="mt-2 divide-y divide-gray-200 dark:divide-gray-800"
          >
            {connections.map((entry) => {
              const label =
                entry.kind === 'request'
                  ? 'wants to connect'
                  : entry.kind === 'connecting'
                    ? 'is connecting'
                    : 'connected with you'
              const href =
                entry.kind === 'request'
                  ? '/connections#requests'
                  : entry.kind === 'connecting'
                    ? '/connections#connecting'
                    : `/u/${encodeURIComponent(localpart(entry.userId))}`
              return (
                <PersonRow
                  key={`${entry.kind}:${entry.userId}`}
                  href={href}
                  heard={heard}
                  userId={entry.userId}
                  displayName={`${entry.displayName ?? localpart(entry.userId)} ${label}`}
                  avatarUrl={entry.avatarUrl}
                >
                  {entry.ts > 0 && (
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                      {when(entry.ts)}
                    </span>
                  )}
                </PersonRow>
              )
            })}
          </ul>
        </section>
      )}
      {list.length === 0 && connections.length === 0 ? (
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
            const kind = room ? heardGroupState(room)?.kind : null
            const postId = n.postId ?? (kind === 'shared' ? n.eventId : null)
            const author =
              room && postId ? roomPosts(room).find((p) => p.eventId === postId)?.author : null
            const alias = room?.getCanonicalAlias()
            const owner = author ?? alias?.match(/^#[up]\.([^:]+):/)?.[1]
            const base =
              kind === 'shared'
                ? `/g/${encodeURIComponent(n.roomId)}`
                : kind === 'dm' || !owner
                  ? `/dm/${encodeURIComponent(n.roomId)}`
                  : `/u/${encodeURIComponent(localpart(owner))}`
            const query = new URLSearchParams({
              event: n.eventId,
              ...(postId ? { post: postId } : {}),
            })
            const label =
              n.kind === 'comment'
                ? 'commented'
                : n.kind === 'reaction'
                  ? `reacted ${n.body}`
                  : 'mentioned you'
            return (
              <PersonRow
                key={n.eventId}
                href={`${base}?${query}`}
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
    </SettingsShell>
  )
}
