'use client'

import Link from 'next/link'
import { unseenNotificationCount, type HeardClient } from '@heard/core'
import { HeardMark } from '@/components/heard-mark'
import { useMediaUrl } from '@/lib/client/media'
import type { OwnProfile } from '@/lib/client/profile'

export function AppHeader({
  heard,
  profile,
}: {
  heard: HeardClient | null
  profile: OwnProfile | null
}) {
  const avatar = useMediaUrl(heard, profile?.avatarUrl ?? null, 96)
  const initial = (profile?.displayName ?? profile?.userId ?? '?')
    .replace(/^@/, '')
    .charAt(0)
    .toUpperCase()
  const unseen = heard ? unseenNotificationCount(heard.matrix) : 0
  return (
    <header className="flex items-center justify-between border-b border-gray-200 pb-4 dark:border-gray-800">
      <Link
        href="/home"
        aria-label="heard"
        className="flex shrink-0 items-center gap-2 text-xl font-semibold tracking-tight"
      >
        <HeardMark size={24} />
        <span>heard</span>
      </Link>
      <Link
        href="/notifications"
        data-testid="activity-link"
        aria-label="Activity"
        className="relative mr-4 ml-auto text-sm underline"
      >
        Activity
        {unseen > 0 ? (
          <span
            data-testid="activity-badge"
            className="absolute -top-2 -right-4 rounded-full bg-blue-600 px-1.5 text-xs text-white"
          >
            {unseen}
          </span>
        ) : null}
      </Link>
      <Link href="/welcome" className="flex items-center gap-3" aria-label="Edit your profile">
        <span data-testid="display-name" className="text-sm text-gray-700 dark:text-gray-200">
          {profile?.displayName ?? profile?.userId ?? ''}
        </span>
        <span className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-gray-200 text-sm font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- object URL from authenticated media
            <img src={avatar} alt="" className="h-full w-full object-cover" />
          ) : (
            initial
          )}
        </span>
      </Link>
    </header>
  )
}
