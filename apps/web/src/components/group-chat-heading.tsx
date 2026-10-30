'use client'

import type { HeardClient } from '@heard/core'
import { groupChatSubtitle } from '@/lib/client/group-chat'
import { GroupAvatar } from './group-avatar'

export interface GroupChatHeadingMember {
  userId: string
  displayName: string | null
  membership: 'join' | 'invite'
}

/**
 * A Messages group chat's header button: picture, name, and who is in it. People who were invited
 * but have not joined yet are listed as "Waiting for … to join", so a quiet chat explains itself.
 */
export function GroupChatHeading({
  heard,
  title,
  avatarMxc,
  others,
  open,
  panelId,
  onToggle,
}: {
  heard: HeardClient | null
  title: string
  avatarMxc: string | null
  /** Members other than you, joined and invited. */
  others: GroupChatHeadingMember[]
  open: boolean
  panelId: string
  onToggle: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <button
      type="button"
      data-testid="group-chat-heading"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={panelId}
      className="inline-flex min-h-11 max-w-full min-w-0 items-center gap-3 rounded-xl pr-3 text-left hover:bg-gray-500/10 focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <GroupAvatar
        heard={heard}
        mxc={avatarMxc}
        name={title}
        members={others.map((m) => ({ userId: m.userId, name: m.displayName ?? m.userId }))}
        size={40}
      />
      <span className="min-w-0">
        <span className="block truncate font-semibold">
          <span className="sr-only">Show group details: </span>
          {title}
        </span>
        <span
          data-testid="group-chat-subtitle"
          className="block truncate text-xs text-gray-600 dark:text-gray-400"
        >
          {groupChatSubtitle(others)}
        </span>
      </span>
    </button>
  )
}
