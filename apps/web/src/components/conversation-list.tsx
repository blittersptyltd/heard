import Link from 'next/link'
import type { HeardClient } from '@heard/core'
import { Avatar } from './person'

export interface ConversationItem {
  id: string
  name: string
  preview: string
  href: string
  unreadCount?: number
  /** The other person, for their profile picture. */
  userId?: string
  avatarMxc?: string | null
}

/** Same conversation rows in the inbox and its responsive stories. */
export function ConversationList({
  items,
  heard = null,
  selectedId = null,
}: {
  items: ConversationItem[]
  heard?: HeardClient | null
  /** The open conversation, highlighted beside the chat on tablet and desktop. */
  selectedId?: string | null
}) {
  return items.length ? (
    <ul data-testid="dms" className="divide-y divide-gray-200 dark:divide-gray-800">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            href={item.href}
            aria-current={item.id === selectedId ? 'page' : undefined}
            className="conversation-row flex min-h-20 items-center gap-4 rounded-xl px-3 py-4 hover:bg-gray-500/10 focus-visible:outline-2"
          >
            <span aria-hidden="true" className="shrink-0">
              <Avatar
                heard={heard}
                mxc={item.avatarMxc ?? null}
                name={item.name}
                userId={item.userId}
                size={40}
              />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate ${item.unreadCount ? 'font-bold' : 'font-medium'}`}>
                {item.name}
              </span>
              <span className="mt-1 block truncate text-sm text-gray-500 dark:text-gray-400">
                {item.preview}
              </span>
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
            <span aria-hidden="true">→</span>
          </Link>
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-gray-500">
      No conversations yet. Choose someone from People to say hello.
    </p>
  )
}
