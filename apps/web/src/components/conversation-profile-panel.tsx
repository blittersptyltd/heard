'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  heardGroupState,
  isPersonaUserId,
  looksLikeProfileRoomOf,
  type HeardClient,
} from '@heard/core'
import { AgentBadge } from './agent-badge'
import { ProfileAbout } from './profile-about'
import { cachedAiListing } from '@/lib/client/ai-directory'
import { cachedProfileInfo } from '@/lib/client/profile-cache'
import { localpart } from '@/lib/client/profile'

/** The connected person's private profile room, when this viewer can read it. */
export function privateProfileRoomId(heard: HeardClient, userId: string): string | null {
  return (
    heard.matrix
      .getRooms()
      .find(
        (room) =>
          room.getMyMembership() === 'join' &&
          heardGroupState(room)?.audience !== 'everyone' &&
          looksLikeProfileRoomOf(room, userId),
      )?.roomId ?? null
  )
}

/**
 * Frame shared by the desktop column, tablet drawer and phone panel: a "Profile" heading that
 * takes focus on open, a 44px close button, then the content.
 */
export function ProfilePanelFrame({
  onClose,
  focusKey,
  children,
}: {
  onClose: () => void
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
        <h2 ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">
          Profile
        </h2>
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

export function ViewProfileLink({ userId }: { userId: string }) {
  return (
    <Link
      href={`/u/${encodeURIComponent(localpart(userId))}`}
      className="inline-flex min-h-11 items-center self-start rounded-full border px-5 text-sm"
    >
      View profile
    </Link>
  )
}

/**
 * v1 profile content for the other person in a conversation: avatar, name, handle, AI or agent
 * badge, bio and intro video, an AI persona's directory summary and interests, and View profile.
 * Everything comes from data this viewer can already see; lookups share the profile and
 * directory caches, so switching conversations does not repeat them.
 */
export function ConversationProfilePanel({
  heard,
  roomId,
  userId,
  name,
  avatarUrl,
  onClose,
}: {
  heard: HeardClient
  /** The conversation, for the agent badge's owner and runtime. */
  roomId: string
  userId: string
  name: string
  avatarUrl: string | null
  onClose: () => void
}) {
  const [profile, setProfile] = useState<{ displayname?: string; avatar_url?: string } | null>(null)
  const [listing, setListing] = useState<{ summary: string; interests: string[] } | null>(null)
  useEffect(() => {
    let active = true
    cachedProfileInfo(heard, userId)
      .then((info) => {
        if (active) setProfile(info)
      })
      .catch(() => undefined)
    if (isPersonaUserId(userId))
      cachedAiListing(heard, userId)
        .then((entry) => {
          if (active && entry) setListing({ summary: entry.summary, interests: entry.interests })
        })
        .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, userId])
  const profileRoomId = privateProfileRoomId(heard, userId)
  return (
    <ProfilePanelFrame onClose={onClose} focusKey={userId}>
      <ProfileAbout
        key={profileRoomId ?? userId}
        heard={heard}
        roomId={profileRoomId}
        name={profile?.displayname || name}
        avatarUrl={profile?.avatar_url ?? avatarUrl}
        userId={userId}
        heading="h3"
        fallbackBio={listing?.summary}
        compactBio
      />
      <div className="empty:hidden">
        <AgentBadge heard={heard} roomId={roomId} userId={userId} />
      </div>
      <AgentInterests interests={listing?.interests ?? []} />
      <ViewProfileLink userId={userId} />
    </ProfilePanelFrame>
  )
}
