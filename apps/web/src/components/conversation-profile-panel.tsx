'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  contactName,
  contactDisplayName,
  setContactName,
  isAgentUserId,
  heardGroupState,
  isPersonaUserId,
  looksLikeProfileRoomOf,
  type HeardClient,
} from '@heard/core'
import { AgentProvenance, ConversationAgentDetails } from './agent-badge'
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
  onBack,
  backLabel = 'Back',
  focusKey,
  children,
}: {
  onClose: () => void
  /** Shown when this profile was opened from another panel (a group's member list). */
  onBack?: () => void
  backLabel?: string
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
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
        ) : null}
        <h2 ref={heading} tabIndex={-1} className="mr-auto text-base font-semibold outline-none">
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
  onClose,
  onBack,
}: {
  heard: HeardClient
  /** The conversation, for the small print saying who manages an agent and where it runs. */
  roomId: string
  userId: string
  name: string
  avatarUrl: string | null
  onClose: () => void
  /** Return to the group panel this member was opened from. */
  onBack?: () => void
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
    <ProfilePanelFrame
      onClose={onClose}
      onBack={onBack}
      backLabel="Back to group"
      focusKey={userId}
    >
      <ProfileAbout
        key={profileRoomId ?? userId}
        heard={heard}
        roomId={profileRoomId}
        name={contactDisplayName(heard.matrix, userId, profile?.displayname || name)}
        avatarUrl={profile?.avatar_url ?? avatarUrl}
        userId={userId}
        profileHref={`/u/${encodeURIComponent(localpart(userId))}`}
        heading="h3"
        fallbackBio={listing?.summary}
        compactBio
      />
      {isAgentUserId(userId) ? (
        <ContactNameEditor key={userId} heard={heard} userId={userId} />
      ) : null}
      <ConversationAgentDetails heard={heard} roomId={roomId} userId={userId} />
      <AgentInterests interests={listing?.interests ?? []} />
      <div className="mt-auto pt-4 empty:hidden">
        <AgentProvenance heard={heard} roomId={roomId} userId={userId} />
      </div>
    </ProfilePanelFrame>
  )
}

export function ContactNameEditor({ heard, userId }: { heard: HeardClient; userId: string }) {
  const [name, setName] = useState(() => contactName(heard.matrix, userId) ?? '')
  const [editing, setEditing] = useState(false)
  const [savedName, setSavedName] = useState(name)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  if (!editing)
    return (
      <div className="mt-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Friendly name</p>
            <p>
              {savedName ||
                contactDisplayName(
                  heard.matrix,
                  userId,
                  heard.matrix.getUser?.(userId)?.displayName,
                )}
            </p>
          </div>
          <button
            type="button"
            className="heard-glass-action inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            aria-label="Edit name"
            title="Edit name"
            onClick={() => {
              setName(savedName)
              setError('')
              setFeedback('')
              setEditing(true)
            }}
          >
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m16 3 5 5M4 20l4-1L21 6a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" />
            </svg>
          </button>
        </div>
        {feedback ? (
          <p role="status" className="text-sm">
            {feedback}
          </p>
        ) : null}
      </div>
    )
  return (
    <form
      className="mt-4 space-y-2"
      onSubmit={async (event) => {
        event.preventDefault()
        if (saving) return
        setSaving(true)
        setError('')
        setFeedback('')
        try {
          await setContactName(heard.matrix, userId, name)
          setSavedName(name.trim())
          setEditing(false)
          setFeedback('Name saved')
        } catch {
          setError('Could not save the name. Please try again.')
        } finally {
          setSaving(false)
        }
      }}
    >
      <label className="block text-sm" htmlFor="contact-friendly-name">
        Friendly name
      </label>
      <p className="text-xs text-muted-foreground">
        Only for you, across your devices. Leave blank to use their profile name.
      </p>
      <input
        id="contact-friendly-name"
        value={name}
        maxLength={80}
        disabled={saving}
        onChange={(e) => {
          setName(e.target.value)
          setFeedback('')
        }}
        className="w-full rounded-full border border-gray-300 px-4 py-3 text-base dark:border-gray-700"
      />
      <button className="heard-glass-action min-h-11 px-4" disabled={saving}>
        {saving ? 'Saving…' : 'Save name'}
      </button>
      <button
        type="button"
        disabled={saving}
        className="min-h-11 px-4"
        onClick={() => {
          setEditing(false)
          setError('')
        }}
      >
        Cancel
      </button>
      {feedback ? (
        <p role="status" className="text-sm">
          {feedback}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
    </form>
  )
}
