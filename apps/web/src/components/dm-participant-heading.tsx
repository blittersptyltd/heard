'use client'

import Link from 'next/link'
import { AgentRoleLabel } from './agent-access-summary'
import { useHarnessDirectory } from '@/lib/client/use-harness-directory'
import { conversationAgentRole, pairedPhotoSource } from '@/lib/client/agent-role'
import type { ReactNode } from 'react'
import type { HeardClient } from '@heard/core'
import { Avatar } from './person'
import { localpart } from '@/lib/client/profile'

export function DmParticipantHeading({
  heard,
  userId,
  name,
  avatarUrl,
  onOpenProfile,
  profileOpen = false,
  panelId,
  connectionStatus,
  roomId = null,
}: {
  heard: HeardClient | null
  userId: string
  name: string
  avatarUrl: string | null
  /** Messages: the avatar and name open the profile panel instead of leaving the chat. */
  onOpenProfile?: () => void
  profileOpen?: boolean
  panelId?: string
  connectionStatus?: ReactNode
  roomId?: string | null
}) {
  const reports = useHarnessDirectory(heard)
  const role = conversationAgentRole(heard, roomId, userId)
  const photoUserId = pairedPhotoSource(heard, userId, role?.privateChat, reports)
  const identity = (
    <>
      <Avatar
        heard={heard}
        mxc={avatarUrl}
        name={name}
        size={40}
        userId={userId}
        photoUserId={photoUserId ?? userId}
      />
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-2" data-testid="dm-name-line">
          <span className="truncate">{name}</span>
          {connectionStatus}
        </span>
        {role && <AgentRoleLabel {...role} />}
      </span>
    </>
  )
  return onOpenProfile ? (
    <button
      type="button"
      data-testid="dm-participant"
      onClick={onOpenProfile}
      aria-expanded={profileOpen}
      aria-controls={panelId}
      aria-label={`Show ${name}'s profile`}
      className="inline-flex min-h-11 max-w-full min-w-0 items-center gap-3 rounded-xl text-left hover:bg-gray-500/10 focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {identity}
    </button>
  ) : (
    <Link
      href={`/u/${encodeURIComponent(localpart(userId))}`}
      className="inline-flex min-h-11 max-w-full min-w-0 items-center gap-3 rounded-xl hover:bg-gray-500/10 focus-visible:outline-2 focus-visible:outline-offset-2"
      aria-label={`View ${name}'s profile`}
    >
      {identity}
    </Link>
  )
}
