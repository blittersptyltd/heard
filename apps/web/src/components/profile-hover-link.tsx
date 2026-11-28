'use client'

import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { localpart, type HeardClient } from '@heard/core'
import { cachedProfileInfo } from '@/lib/client/profile-cache'
import { Avatar } from '@/components/person'

export { cachedProfileInfo }

export function ProfileHoverLink({
  heard,
  userId,
  children,
  className = '',
  fallbackName,
}: {
  heard: HeardClient
  userId: string
  children?: ReactNode
  className?: string
  fallbackName?: string
}) {
  const [profile, setProfile] = useState({
    name: fallbackName || localpart(userId),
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
            name:
              value.displayname?.trim() && value.displayname.trim() !== userId
                ? value.displayname.trim()
                : fallbackName || localpart(userId),
            avatarUrl: value.avatar_url ?? null,
          }))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [heard, userId, fallbackName])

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
    <span className="group/profile-link relative inline-block min-w-0 max-w-full">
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
          <Avatar
            heard={heard}
            userId={userId}
            mxc={profile.avatarUrl}
            name={profile.name}
            size={40}
          />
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
