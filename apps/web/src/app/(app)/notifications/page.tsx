'use client'

import { notifications } from '@/lib/client/web-comments'
import { useContentWarnings } from '@/lib/client/use-content-warnings'
import { ConnectionRequests } from '@/components/connection-requests'
import { SettingsSection } from '@/components/workspace-layout'
import { SettingsShell } from '@/components/settings-shell'
import { useEffect, useState } from 'react'
import {
  blockedByNotices,
  deletedGroupNotices,
  heardGroupState,
  isGroupChat,
  connectionActivity,
  roomPosts,
  localpart,
  memberDisplayName,
  markNotificationsSeen,
  notificationsSeenAt,
} from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { PersonRow } from '@/components/person'
import { NotificationsToggle } from '@/components/notifications-toggle'
import { loadPublicPostMentions, type PublicMentionEntry } from '@/lib/client/post-mentions'
import { activityText } from '@/lib/client/activity-text'
import type { HeardClient } from '@heard/core'
import type { HeardNotification } from '@/lib/client/web-comments'

type Room = NonNullable<ReturnType<HeardClient['matrix']['getRoom']>>

/** The text of what the activity is about, as this device decrypted it; media and gaps are null. */
function targetText(room: Room, n: HeardNotification, warningsEnabled: boolean): string | null {
  if (!n.targetId) return null
  if (!n.chat) {
    const post = roomPosts(room).find((p) => p.eventId === n.targetId)
    return (warningsEnabled && post?.contentWarning) || post?.body || null
  }
  const event = room.findEventById(n.targetId)
  if (!event || event.isDecryptionFailure() || event.isRedacted()) return null
  const content = event.getContent<{ msgtype?: string; body?: unknown }>()
  return content.msgtype === 'm.text' && typeof content.body === 'string' ? content.body : null
}

export default function NotificationsPage() {
  const { heard } = useHeard()
  const warningsEnabled = useContentWarnings(heard)
  const [view, setView] = useState<'activity' | 'preferences'>('activity')
  const version = useRoomsVersion(heard)
  void version
  const list = heard ? notifications(heard.matrix) : []
  const seenAt = heard ? notificationsSeenAt(heard.matrix) : 0
  const connections = heard ? connectionActivity(heard.matrix) : []
  const blockedBy = heard ? blockedByNotices(heard.matrix) : []
  const deletedHerds = heard ? deletedGroupNotices(heard.matrix) : []
  const [publicMentions, setPublicMentions] = useState<PublicMentionEntry[]>([])

  useEffect(() => {
    if (!heard) return
    let active = true
    loadPublicPostMentions(heard, heard.userId)
      .then(({ entries }) => {
        if (active) setPublicMentions(entries)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, version])
  const visiblePublicMentions = publicMentions.filter(
    (entry) => !list.some((item) => item.eventId === entry.eventId),
  )

  useEffect(() => {
    if (!heard) return
    const timer = setTimeout(() => markNotificationsSeen(heard.matrix).catch(() => undefined), 1500)
    return () => clearTimeout(timer)
  }, [heard])

  const activity = [
    ...blockedBy.map((notice) => ({
      key: `blocked:${notice.userId}:${notice.ts}`,
      href: `/u/${encodeURIComponent(localpart(notice.userId))}`,
      userId: notice.userId,
      displayName: `${heard?.matrix.getUser(notice.userId)?.displayName ?? localpart(notice.userId)} blocked you`,
      avatarUrl: null,
      ts: notice.ts,
      unread: notice.ts > seenAt,
    })),
    ...deletedHerds.map((notice) => ({
      key: `herd-deleted:${notice.roomId}`,
      href: `/g/${encodeURIComponent(notice.roomId)}`,
      userId: notice.by,
      displayName: `${notice.byName ?? heard?.matrix.getUser(notice.by)?.displayName ?? localpart(notice.by)} deleted the community ${notice.name}`,
      avatarUrl: null,
      ts: notice.ts,
      unread: notice.ts > seenAt,
    })),
    ...connections.map((entry) => {
      const label =
        entry.kind === 'request'
          ? 'wants to connect'
          : entry.kind === 'connecting'
            ? 'is connecting'
            : 'connected with you'
      return {
        key: `connection:${entry.kind}:${entry.userId}`,
        href:
          entry.kind === 'request'
            ? '#requests'
            : entry.kind === 'connecting'
              ? '/connections#connecting'
              : `/u/${encodeURIComponent(localpart(entry.userId))}`,
        userId: entry.userId,
        displayName: `${entry.displayName ?? localpart(entry.userId)} ${label}`,
        avatarUrl: entry.avatarUrl,
        ts: entry.ts,
        unread: false,
      }
    }),
    ...visiblePublicMentions.map((entry) => ({
      key: `mention:${entry.roomId}:${entry.eventId}`,
      href: `/u/${encodeURIComponent(localpart(entry.authorUserId))}?post=${encodeURIComponent(entry.eventId)}`,
      userId: entry.authorUserId,
      displayName: `${entry.authorName} tagged you in a post`,
      avatarUrl: entry.authorAvatarUrl,
      ts: entry.postTs,
      unread: entry.postTs > seenAt,
      detail: (warningsEnabled && entry.post.contentWarning) || entry.post.body,
    })),
    ...list.map((n) => {
      const room = heard?.matrix.getRoom(n.roomId)
      const member = room?.getMember(n.from)
      const kind = room ? heardGroupState(room)?.kind : null
      // A Messages group chat is a shared room too, but it lives in Messages, not Groups.
      const chat = n.chat || (room ? isGroupChat(room) : false)
      const postId = chat ? null : (n.postId ?? (kind === 'shared' ? n.eventId : null))
      const author =
        room && postId ? roomPosts(room).find((p) => p.eventId === postId)?.author : null
      const alias = room?.getCanonicalAlias()
      const owner = author ?? alias?.match(/^#[up]\.([^:]+):/)?.[1]
      const base = chat
        ? `/messages/${encodeURIComponent(n.roomId)}`
        : kind === 'shared'
          ? `/g/${encodeURIComponent(n.roomId)}`
          : kind === 'dm' || !owner
            ? `/messages/${encodeURIComponent(n.roomId)}`
            : `/u/${encodeURIComponent(localpart(owner))}`
      const query = new URLSearchParams({ event: n.eventId, ...(postId ? { post: postId } : {}) })
      const { action, snippet } = activityText(
        n,
        {
          target: room ? targetText(room, n, warningsEnabled) : null,
          group: room && kind === 'shared' ? room.name || null : null,
        },
        { full: true },
      )
      return {
        key: `event:${n.roomId}:${n.eventId}`,
        href: `${base}?${query}`,
        userId: n.from,
        displayName: (member && memberDisplayName(member)) || localpart(n.from),
        action,
        avatarUrl: member?.getMxcAvatarUrl() ?? null,
        ts: n.ts,
        unread: n.ts > seenAt,
        detail: snippet,
        postTimestamp:
          room && postId ? roomPosts(room).find((p) => p.eventId === postId)?.ts : undefined,
      }
    }),
  ].sort((a, b) => b.ts - a.ts || a.key.localeCompare(b.key))

  return (
    <SettingsShell
      heard={heard}
      title="Notifications"
      active="/notifications"
      intro="Comments, reactions, mentions and connection requests."
    >
      <nav className="settings-tabs" aria-label="Notification views">
        <button
          type="button"
          aria-pressed={view === 'activity'}
          aria-controls="notification-activity"
          onClick={() => setView('activity')}
        >
          Activity
        </button>
        <button
          type="button"
          aria-pressed={view === 'preferences'}
          aria-controls="notification-preferences"
          onClick={() => setView('preferences')}
        >
          Preferences
        </button>
      </nav>
      <div id="notification-preferences" hidden={view !== 'preferences'}>
        <SettingsSection
          title="Push notifications"
          description="Choose which updates reach you and manage alerts on this device."
          layout="split"
        >
          <NotificationsToggle heard={heard} />
        </SettingsSection>
      </div>
      <div id="notification-activity" hidden={view !== 'activity'}>
        <SettingsSection
          title="Recent activity"
          description="Comments, likes and updates from your people."
        >
          {heard && heard.connectionRequests().length > 0 && (
            <section id="requests" aria-label="Connection requests">
              <h2 className="font-semibold">Connection requests</h2>
              <ConnectionRequests heard={heard} />
            </section>
          )}
          {activity.length === 0 ? (
            <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">
              Nothing yet. Connection requests, comments, reactions and mentions land here.
            </p>
          ) : (
            <ul
              data-testid="notifications"
              className="mt-4 divide-y divide-gray-200 dark:divide-gray-800"
            >
              {activity.map((entry) => (
                <PersonRow
                  key={entry.key}
                  href={entry.href}
                  heard={heard}
                  userId={entry.userId}
                  displayName={entry.displayName}
                  avatarUrl={entry.avatarUrl}
                  action={(entry as { action?: string }).action}
                  detail={(entry as { detail?: string | null }).detail}
                  expanded
                  timestamp={entry.ts}
                  postTimestamp={(entry as { postTimestamp?: number }).postTimestamp}
                >
                  {entry.unread && (
                    <span aria-label="new" className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />
                  )}
                </PersonRow>
              ))}
            </ul>
          )}
        </SettingsSection>
      </div>
    </SettingsShell>
  )
}
