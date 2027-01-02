'use client'

import Link from 'next/link'
import { useEffect, useRef, type ReactNode } from 'react'
import { isAgentUserId, type HeardClient } from '@heard/core'
import { localpart } from '@/lib/client/profile'
import { AiTag } from './ai-tag'
import { GroupAvatar } from './group-avatar'
import { Avatar } from './person'

export interface GroupChatMemberRow {
  userId: string
  name: string
  avatarMxc: string | null
  role: 'admin' | 'member'
  invited: boolean
}

/** Same frame as the DM profile panel, headed "Group chat". */
function GroupPanelFrame({
  onClose,
  focusKey,
  children,
}: {
  onClose: () => void
  focusKey: string
  children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [focusKey])
  return (
    <div className="messenger-panel-inner">
      <div className="messenger-panel-head">
        <h2 ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">
          Group chat
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close group chat details"
          className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-gray-500/10"
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      {children}
    </div>
  )
}

/** The right-hand panel of a group chat: picture, name, and every member, each opening their profile. */
export function GroupChatPanel({
  heard,
  roomId,
  name,
  avatarMxc,
  members,
  me,
  onClose,
  onOpenMember,
}: {
  heard: HeardClient | null
  roomId: string
  name: string
  avatarMxc: string | null
  members: GroupChatMemberRow[]
  me: string
  onClose: () => void
  /** Open a member's profile in this column. Without it, rows link to the full profile page. */
  onOpenMember?: (userId: string) => void
}) {
  const joined = members.filter((m) => !m.invited).length
  return (
    <GroupPanelFrame onClose={onClose} focusKey={roomId}>
      <div data-testid="group-chat-panel" className="flex flex-col items-center gap-2 text-center">
        <GroupAvatar
          heard={heard}
          mxc={avatarMxc}
          name={name}
          members={members.filter((m) => m.userId !== me)}
          size={96}
        />
        <h3 data-testid="group-chat-name" className="text-xl font-semibold break-words">
          {name}
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          Group chat · {joined} {joined === 1 ? 'member' : 'members'}
          {members.length > joined ? ` · ${members.length - joined} invited` : ''}
        </p>
      </div>
      <section aria-labelledby={`${roomId}-members`} className="mt-4">
        <h3
          id={`${roomId}-members`}
          className="text-xs tracking-widest text-gray-600 uppercase dark:text-gray-400"
        >
          Members
        </h3>
        <ul data-testid="group-chat-members" className="mt-2 flex flex-col">
          {members.map((member) => {
            const row = (
              <>
                <Avatar
                  heard={heard}
                  mxc={member.avatarMxc}
                  name={member.name}
                  userId={member.userId}
                  size={40}
                />
                <span className="min-w-0 flex-1 truncate">
                  <span className="sr-only">View profile: </span>
                  {member.name}
                  {member.userId === me ? ' (you)' : ''}
                </span>
                {isAgentUserId(member.userId) && <AiTag testId="member-agent" />}
                {member.role === 'admin' && (
                  <span className="text-xs text-gray-600 dark:text-gray-400">Admin</span>
                )}
                {member.invited && (
                  <span className="text-xs text-gray-600 dark:text-gray-400">Invited</span>
                )}
              </>
            )
            const className =
              'flex min-h-14 w-full items-center gap-3 rounded-xl px-2 text-left hover:bg-gray-500/10 focus-visible:outline-2'
            return (
              <li key={member.userId}>
                {onOpenMember ? (
                  <button
                    type="button"
                    data-testid="group-member"
                    className={className}
                    onClick={() => onOpenMember(member.userId)}
                  >
                    {row}
                  </button>
                ) : (
                  <Link
                    href={`/u/${encodeURIComponent(localpart(member.userId))}`}
                    className={className}
                  >
                    {row}
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      </section>
    </GroupPanelFrame>
  )
}
