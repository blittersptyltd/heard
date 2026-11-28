'use client'

import Link from 'next/link'
import { AiPersonaIcon } from './ai-persona-icon'
import { AgentRoleLabel } from './agent-access-summary'
import { useHarnessDirectory } from '@/lib/client/use-harness-directory'
import { conversationAgentRole, pairedPhotoSource } from '@/lib/client/agent-role'
import type { ReactNode } from 'react'
import { isPersonaUserId, type HeardClient } from '@heard/core'
import { Avatar } from './person'
import { localpart } from '@/lib/client/profile'

export function DmParticipantHeading({
  heard,
  userId,
  name,
  avatarUrl,
  onShowAiNotice,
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
  onShowAiNotice: () => void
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
  return (
    <span className="inline-flex max-w-full items-center gap-0">
      {onOpenProfile ? (
        <button
          type="button"
          data-testid="dm-participant"
          onClick={onOpenProfile}
          aria-expanded={profileOpen}
          aria-controls={panelId}
          aria-label={`Show ${name}'s profile`}
          className="inline-flex min-h-11 min-w-0 items-center gap-3 rounded-xl pr-0 text-left hover:bg-gray-500/10 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {identity}
        </button>
      ) : (
        <Link
          href={`/u/${encodeURIComponent(localpart(userId))}`}
          className="inline-flex min-h-11 min-w-0 items-center gap-3 rounded-xl pr-0 hover:bg-gray-500/10 focus-visible:outline-2 focus-visible:outline-offset-2"
          aria-label={`View ${name}'s profile`}
        >
          {identity}
        </Link>
      )}
      {isPersonaUserId(userId) && role?.role === 'social' && (
        <button
          type="button"
          aria-label="About AI replies"
          title="AI persona · About replies"
          onClick={onShowAiNotice}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-violet-700 hover:bg-violet-100 dark:text-violet-300 dark:hover:bg-violet-950"
        >
          <AiPersonaIcon />
        </button>
      )}
    </span>
  )
}
