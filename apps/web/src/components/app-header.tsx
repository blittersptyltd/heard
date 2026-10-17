'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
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
  const path = usePathname()
  const avatar = useMediaUrl(heard, profile?.avatarUrl ?? null, 96)
  const initial = (profile?.displayName ?? profile?.userId ?? '?')
    .replace(/^@/, '')
    .charAt(0)
    .toUpperCase()
  const unseen = heard ? unseenNotificationCount(heard.matrix) : 0
  return (
    <header className="app-header">
      <Link
        href="/home"
        aria-label="heard"
        className="flex shrink-0 items-center gap-2 text-xl font-semibold tracking-tight"
      >
        <HeardMark size={24} />
        <span>heard</span>
      </Link>
      <nav aria-label="Main navigation" className="app-nav">
        <Link href="/home" aria-current={path === '/home' ? 'page' : undefined}>
          Home
        </Link>
        <Link
          href="/notifications"
          data-testid="activity-link"
          aria-current={path === '/notifications' ? 'page' : undefined}
        >
          Activity{' '}
          {unseen > 0 && (
            <span data-testid="activity-badge" className="nav-badge">
              {unseen}
            </span>
          )}
        </Link>
        <Link
          href="/settings"
          data-testid="settings-link"
          aria-current={path?.startsWith('/settings') ? 'page' : undefined}
        >
          Settings
        </Link>
      </nav>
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
