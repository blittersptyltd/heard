'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { localpart, type HeardClient } from '@heard/core'
import { Avatar } from '@/components/person'

type ProfileInfo = { displayname?: string; avatar_url?: string }
const PROFILE_TTL_MS = 5 * 60_000
const profileInfo = new Map<string, { at: number; info: Promise<ProfileInfo> }>()

/**
 * One profile request per user for a few minutes, shared by every link to them. A thread with
 * many comments from the same people no longer asks the homeserver once per comment.
 */
export function cachedProfileInfo(
  heard: Pick<HeardClient, 'matrix'>,
  userId: string,
  now = Date.now(),
): Promise<ProfileInfo> {
  const hit = profileInfo.get(userId)
  if (hit && now - hit.at < PROFILE_TTL_MS) return hit.info
  const info = heard.matrix.getProfileInfo(userId) as Promise<ProfileInfo>
  const entry = { at: now, info }
  profileInfo.set(userId, entry)
  info.catch(() => {
    if (profileInfo.get(userId) === entry) profileInfo.delete(userId)
  })
  return info
}

export function ProfileHoverLink({
  heard,
  userId,
  children,
  className = '',
}: {
  heard: HeardClient
  userId: string
  children?: ReactNode
  className?: string
}) {
  const [profile, setProfile] = useState({
    name: localpart(userId),
    avatarUrl: null as string | null,
    bio: undefined as string | undefined,
  })
  useEffect(() => {
    let active = true
    cachedProfileInfo(heard, userId)
      .then((value) => {
        if (active)
          setProfile((current) => ({
            ...current,
            name: value.displayname?.trim() || localpart(userId),
            avatarUrl: value.avatar_url ?? null,
          }))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, userId])

  function loadBio(): void {
    if (profile.bio !== undefined) return
    fetch(`/api/public-profile?username=${encodeURIComponent(localpart(userId))}`)
      .then(async (response) => {
        if (!response.ok) return ''
        const data = (await response.json()) as { profile?: { details?: { bio?: string } } }
        return data.profile?.details?.bio?.trim() ?? ''
      })
      .then((bio) => setProfile((current) => ({ ...current, bio })))
      .catch(() => undefined)
  }

  return (
    <span className="group/profile-link relative inline-block">
      <Link
        href={`/u/${localpart(userId)}`}
        className={className}
        onMouseEnter={loadBio}
        onFocus={loadBio}
      >
        {children ?? profile.name}
      </Link>
      <span className="pointer-events-none absolute bottom-full left-0 z-30 mb-2 hidden w-64 rounded-xl border border-gray-200 bg-white p-3 text-left text-gray-950 shadow-xl group-hover/profile-link:block group-focus-within/profile-link:block dark:border-gray-700 dark:bg-gray-900 dark:text-white">
        <span className="flex items-center gap-3">
          <Avatar heard={heard} mxc={profile.avatarUrl} name={profile.name} size={40} />
          <span className="min-w-0">
            <span className="block truncate font-medium">{profile.name}</span>
            <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
              @{localpart(userId)}
            </span>
          </span>
        </span>
        {profile.bio ? (
          <span className="mt-2 line-clamp-3 block text-xs leading-relaxed text-gray-600 dark:text-gray-300">
            {profile.bio}
          </span>
        ) : null}
      </span>
    </span>
  )
}
