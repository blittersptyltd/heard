'use client'

import Link from 'next/link'
import { useCallback, useSyncExternalStore, type KeyboardEvent } from 'react'
import {
  isAgentUserId,
  reportedAgentPresence,
  watchAgentPresence,
  type HeardClient,
} from '@heard/core'
import { Avatar } from './person'
import { AGENT_ROLE_LABELS, type AgentRole } from '@/lib/agent-role'
import { AiTag } from './ai-tag'
import { GroupAvatar, type GroupAvatarMember } from './group-avatar'

function AgentLight({
  heard,
  userId,
  direct,
}: {
  heard: HeardClient | null
  userId: string
  direct: boolean
}) {
  const subscribe = useCallback(
    (refresh: () => void) =>
      heard && !direct ? watchAgentPresence(heard.matrix, refresh) : () => {},
    [heard, direct],
  )
  const status = useSyncExternalStore(
    subscribe,
    () => (direct ? 'direct' : heard ? reportedAgentPresence(heard.matrix, userId) : 'unknown'),
    () => (direct ? 'direct' : 'unknown'),
  )
  const label = {
    direct: 'Direct management chat',
    online: 'Online',
    offline: 'Offline',
    unknown: 'Presence unavailable',
  }[status]
  return (
    <span
      className="agent-avatar-light"
      data-state={status}
      role="img"
      aria-label={label}
      title={label}
    />
  )
}

export interface ConversationItem {
  id: string
  name: string
  preview: string
  href: string
  unreadCount?: number
  /** The other person, for their profile picture. */
  userId?: string
  photoUserId?: string
  avatarMxc?: string | null
  /** The other person is an AI persona or agent. */
  isAgent?: boolean
  agentRole?: AgentRole
  directChat?: boolean
  /** Latest activity (ms), for ordering and the time label. */
  ts?: number
  /** A group chat: avatarMxc is the group picture; these members make the fallback tile. */
  group?: { members: GroupAvatarMember[] }
}

/** Newest conversation first; conversations without messages stay at the end, with stable ties. */
export function sortConversations(items: ConversationItem[]): ConversationItem[] {
  return [...items].sort((a, b) => (b.ts ?? -1) - (a.ts ?? -1) || a.id.localeCompare(b.id))
}

/** "3:05 pm" today, "Mon" this week, otherwise "12 Oct" (or "12 Oct 2025" in another year). */
export function conversationTime(ts: number, now = Date.now()): string {
  const date = new Date(ts)
  const today = new Date(now)
  if (date.toDateString() === today.toDateString())
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
  if (now - ts < 6 * 86_400_000 && now >= ts)
    return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date)
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date)
}

/** Arrow keys move between rows; Home and End jump to the first and last. */
export function nextRowIndex(key: string, current: number, count: number): number | null {
  if (!count) return null
  if (key === 'ArrowDown') return Math.min(count - 1, current + 1)
  if (key === 'ArrowUp') return Math.max(0, current - 1)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

function moveFocus(event: KeyboardEvent<HTMLUListElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[href]'))
  const current = rows.indexOf(document.activeElement as HTMLAnchorElement)
  const next = nextRowIndex(event.key, current, rows.length)
  if (next === null || current === -1) return
  event.preventDefault()
  rows[next]?.focus()
}

/** Same conversation rows in the Messages column and its responsive stories. */
export function ConversationList({
  items,
  heard = null,
  selectedId = null,
  now,
}: {
  items: ConversationItem[]
  heard?: HeardClient | null
  /** The open conversation, highlighted beside the chat on tablet and desktop. */
  selectedId?: string | null
  /** Fixed clock for stories and tests. */
  now?: number
}) {
  return items.length ? (
    <ul
      data-testid="dms"
      onKeyDown={moveFocus}
      className="divide-y divide-gray-200 dark:divide-gray-800"
    >
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={item.href}
            data-chat-kind={
              item.directChat ? 'direct' : item.agentRole === 'social' ? 'social' : undefined
            }
            aria-current={item.id === selectedId ? 'page' : undefined}
            className="conversation-row flex min-h-20 items-center gap-3 rounded-xl px-3 py-3 hover:bg-gray-500/10 focus-visible:outline-2"
          >
            <span className="relative inline-flex shrink-0">
              {item.group ? (
                <GroupAvatar
                  heard={heard}
                  mxc={item.avatarMxc ?? null}
                  name={item.name}
                  members={item.group.members}
                  size={40}
                />
              ) : (
                <Avatar
                  heard={heard}
                  mxc={item.avatarMxc ?? null}
                  name={item.name}
                  userId={item.userId}
                  photoUserId={item.photoUserId ?? item.userId}
                  size={40}
                />
              )}
              {!item.group && item.userId && isAgentUserId(item.userId) && (
                <AgentLight heard={heard} userId={item.userId} direct={!!item.directChat} />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span
                  className={`min-w-0 truncate ${item.unreadCount ? 'font-bold' : 'font-medium'}`}
                >
                  {item.name}
                </span>
                {item.isAgent && !item.agentRole && <AiTag />}
                {item.ts !== undefined && (
                  <time
                    dateTime={new Date(item.ts).toISOString()}
                    className="ml-auto shrink-0 text-xs text-gray-600 dark:text-gray-400"
                  >
                    {conversationTime(item.ts, now)}
                  </time>
                )}
              </span>
              {item.agentRole && (
                <span
                  data-testid="conversation-agent-role"
                  className="block text-xs text-muted-foreground"
                >
                  {AGENT_ROLE_LABELS[item.agentRole]} ·{' '}
                  {item.directChat
                    ? 'Direct Chat'
                    : item.agentRole === 'private'
                      ? 'Connection unverified'
                      : 'Social Chat'}
                </span>
              )}
              <span className="mt-1 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm text-gray-600 dark:text-gray-400">
                  {item.preview}
                </span>
                {!!item.unreadCount && (
                  <span
                    data-testid="conversation-unread"
                    aria-label={`${item.unreadCount} unread ${item.unreadCount === 1 ? 'message' : 'messages'}`}
                    className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-xs font-semibold text-white"
                  >
                    {item.unreadCount > 99 ? '99+' : item.unreadCount}
                  </span>
                )}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-gray-600 dark:text-gray-400">
      No conversations yet. Use + to message a connection or start a group.
    </p>
  )
}
