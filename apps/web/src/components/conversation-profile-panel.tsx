'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { contactDisplayName, isPersonaUserId, type HeardClient } from '@heard/core'
import { ConversationAgentAccess } from './agent-access-summary'
import { useHarnessDirectory } from '@/lib/client/use-harness-directory'
import { conversationAgentRole, pairedPhotoSource } from '@/lib/client/agent-role'
import { AgentProvenance, ConversationAgentDetails } from './agent-badge'
import { AgentSessionSettings } from './management-commands'
import { SettingsIcon } from './settings-icon'
import { ProfileAbout } from './profile-about'
import { cachedAiListing } from '@/lib/client/ai-directory'
import { cachedProfileInfo } from '@/lib/client/profile-cache'
import { localpart } from '@/lib/client/profile'
import { privateProfileRoomId } from '@/lib/client/private-profile-room'
import { useProfileAgentSettingsHref } from '@/lib/client/use-profile-agent-settings'

/**
 * Frame shared by the desktop column, tablet drawer and phone panel: a "Profile" heading that
 * takes focus on open, a 44px close button, then the content.
 */
export function ProfilePanelFrame({
  onClose,
  onBack,
  backLabel = 'Back',
  settingsHref,
  focusKey,
  children,
}: {
  onClose: () => void
  /** Shown when this profile was opened from another panel (a group's member list). */
  onBack?: () => void
  backLabel?: string
  settingsHref?: string
  /** Focus moves to the heading again when this changes (another conversation). */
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
        {onBack ? (
          <button
            type="button"
            data-testid="profile-panel-back"
            onClick={onBack}
            aria-label={backLabel}
            className="-ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-500/10"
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
              strokeLinejoin="round"
            >
              <path d="M19 12H5m6-6-6 6 6 6" />
            </svg>
          </button>
        ) : null}
        <h2 ref={heading} tabIndex={-1} className="mr-auto text-base font-semibold outline-none">
          Profile
        </h2>
        {settingsHref && (
          <Link
            href={settingsHref}
            aria-label="Settings"
            title="Settings"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-500/10 focus-visible:outline-2"
          >
            <SettingsIcon />
          </Link>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close profile"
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

export function AgentInterests({ interests }: { interests: string[] }) {
  if (!interests.length) return null
  return (
    <section aria-labelledby="agent-interests" data-testid="agent-interests">
      <h3
        id="agent-interests"
        className="text-xs uppercase tracking-widest text-gray-600 dark:text-gray-400"
      >
        Interests
      </h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {interests.map((interest) => (
          <li
            key={interest}
            className="rounded-full border border-gray-200 px-3 py-1 text-sm dark:border-gray-700"
          >
            {interest}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * v1 profile content for the other person in a conversation: avatar, name and handle (with the AI
 * tag), bio and intro video, an AI persona's directory summary and interests, and small print at
 * the bottom saying who manages an agent and where it runs. The avatar and
 * name link to the full profile.
 * Everything comes from data this viewer can already see; lookups share the profile and
 * directory caches, so switching conversations does not repeat them.
 */
export function ConversationProfilePanel({
  heard,
  roomId,
  userId,
  name,
  avatarUrl,
  onShowAiNotice,
  onClose,
  onBack,
}: {
  heard: HeardClient
  /** The conversation, for the small print saying who manages an agent and where it runs. */
  roomId: string
  userId: string
  name: string
  avatarUrl: string | null
  onShowAiNotice?: () => void
  onClose: () => void
  /** Return to the group panel this member was opened from. */
  onBack?: () => void
}) {
  const role = conversationAgentRole(heard, roomId, userId)
  const reports = useHarnessDirectory(heard)
  const displayId = pairedPhotoSource(heard, userId, role?.privateChat, reports) ?? userId
  const useSocialProfile = role?.role === 'social' || displayId !== userId
  const settingsHref = useProfileAgentSettingsHref(heard, userId)
  const [profileResult, setProfile] = useState<{
    userId: string
    displayname?: string
    avatar_url?: string
  } | null>(null)
  const [listingResult, setListing] = useState<{
    userId: string
    summary: string
    interests: string[]
  } | null>(null)
  const profile = profileResult?.userId === displayId ? profileResult : null
  const listing = listingResult?.userId === displayId && useSocialProfile ? listingResult : null
  useEffect(() => {
    let active = true
    cachedProfileInfo(heard, displayId)
      .then((info) => {
        if (active) setProfile({ ...info, userId: displayId })
      })
      .catch(() => undefined)
    if (isPersonaUserId(displayId) && useSocialProfile)
      cachedAiListing(heard, displayId)
        .then((entry) => {
          if (active && entry)
            setListing({ userId: displayId, summary: entry.summary, interests: entry.interests })
        })
        .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, displayId, useSocialProfile])
  const profileRoomId = privateProfileRoomId(heard, userId)
  return (
    <ProfilePanelFrame
      onClose={onClose}
      onBack={onBack}
      backLabel="Back to group chat"
      settingsHref={settingsHref}
      focusKey={userId}
    >
      <ProfileAbout
        heard={heard}
        roomId={profileRoomId}
        name={contactDisplayName(heard.matrix, userId, profile?.displayname || name)}
        avatarUrl={profile?.avatar_url ?? avatarUrl}
        userId={userId}
        profileHref={
          role && role.role !== 'social' ? undefined : `/u/${encodeURIComponent(localpart(userId))}`
        }
        heading="h3"
        fallbackBio={listing?.summary}
      />
      {onShowAiNotice && (
        <button
          type="button"
          onClick={onShowAiNotice}
          className="min-h-11 self-start text-sm underline underline-offset-2"
        >
          About AI replies
        </button>
      )}
      <ConversationAgentDetails heard={heard} roomId={roomId} userId={userId} />
      <AgentSessionSettings heard={heard} roomId={roomId} />
      <AgentInterests interests={role?.role === 'social' ? (listing?.interests ?? []) : []} />
      <div className="mt-auto pt-4 empty:hidden">
        <AgentProvenance heard={heard} roomId={roomId} userId={userId} />
      </div>
      <ConversationAgentAccess
        key={`${roomId}:${userId}`}
        heard={heard}
        roomId={roomId}
        userId={userId}
        collapsible
      />
    </ProfilePanelFrame>
  )
}
