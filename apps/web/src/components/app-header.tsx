'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef } from 'react'
import { usePathname } from 'next/navigation'
import {
  unreadDmCount,
  unreadGroupChatTotal,
  unseenNotificationCount,
  type HeardClient,
} from '@heard/core'
import { DeviceApprovalBanner } from '@/components/device-approval-banner'
import { HeardMark } from '@/components/heard-mark'
import { OperationsLink, useIsOperator } from '@/components/operations-link'
import { conversationInvites, groupChatInvites, useRoomsVersion } from '@/lib/client/use-heard'
import { useMediaUrl } from '@/lib/client/media'
import { localpart, type OwnProfile } from '@/lib/client/profile'
import { useMediaQuery } from '@/lib/client/media-query'
import { SWIPE_QUERY } from '@/lib/client/feed-swipe'

export function AppHeader({
  heard,
  profile,
  operator,
  onYou,
}: {
  heard: HeardClient | null
  profile: OwnProfile | null
  /**
   * Home and Herds on phones: the avatar opens the You panel (as a swipe right on Main feed does).
   * Desktop always links to your profile page.
   */
  onYou?: () => void
  /** Overrides the operator check (stories and tests). */
  operator?: boolean
}) {
  const roomsVersion = useRoomsVersion(heard)
  const detected = useIsOperator(operator === undefined ? heard : null)
  const showOperations = operator ?? detected
  const path = usePathname()
  const navigation = useRef<HTMLElement>(null)
  // Phones: the bottom bar switches tabs like a native app, without stacking history. Then the
  // iOS edge swipe (history back) has little to go back to, and never to an older page.
  const tabs = useMediaQuery(SWIPE_QUERY)
  useEffect(() => {
    navigation.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [path])
  const avatar = useMediaUrl(heard, profile?.avatarUrl ?? null, 96)
  const initial = (profile?.displayName ?? profile?.userId ?? '?')
    .replace(/^@/, '')
    .charAt(0)
    .toUpperCase()
  const myPage = heard ? `/u/${encodeURIComponent(localpart(heard.userId))}` : '/home'
  const { connectionRequests, groupRequests, messageNotices, unseen } = useMemo(() => {
    // Matrix mutates its room objects in place; the version makes this a live snapshot.
    void roomsVersion
    const requests = heard?.connectionRequests().length ?? 0
    return {
      connectionRequests: requests,
      groupRequests: conversationInvites(heard, false).length,
      messageNotices:
        conversationInvites(heard, true).length +
        groupChatInvites(heard).length +
        (heard ? unreadDmCount(heard.matrix) + unreadGroupChatTotal(heard.matrix) : 0),
      unseen: heard ? unseenNotificationCount(heard.matrix) + requests : 0,
    }
  }, [heard, roomsVersion])
  return (
    <header className="app-header">
      <DeviceApprovalBanner heard={heard} />
      <div className="app-brand">
        <Link
          replace={tabs}
          href="/home"
          aria-label="heard"
          className="flex shrink-0 items-center gap-2 text-xl font-semibold tracking-tight"
        >
          <HeardMark size={24} />
          <span>heard</span>
        </Link>
        {showOperations && <OperationsLink active={path?.startsWith('/operator') ?? false} />}
      </div>
      <nav ref={navigation} aria-label="Main navigation" className="app-nav">
        <Link replace={tabs} href="/home" aria-current={path === '/home' ? 'page' : undefined}>
          Home
        </Link>
        <Link
          replace={tabs}
          href="/discover/ai"
          aria-label="Discover AI"
          aria-current={path === '/discover/ai' ? 'page' : undefined}
        >
          Discover
        </Link>
        <Link
          replace={tabs}
          href="/connections"
          data-testid="people-link"
          aria-current={path === '/connections' || path === '/invites' ? 'page' : undefined}
        >
          People
          {connectionRequests > 0 && (
            <span className="nav-badge" aria-label="Connection requests">
              {connectionRequests}
            </span>
          )}
        </Link>
        <Link
          replace={tabs}
          href="/herds"
          data-testid="groups-link"
          aria-current={path?.startsWith('/herds') || path?.startsWith('/g/') ? 'page' : undefined}
        >
          Herds{' '}
          {groupRequests > 0 && (
            <span className="nav-badge" aria-label={`${groupRequests} herd invitations`}>
              {groupRequests}
            </span>
          )}
        </Link>
        <Link
          replace={tabs}
          href="/messages"
          data-testid="messages-link"
          aria-current={
            path?.startsWith('/messages') || path?.startsWith('/dm/') ? 'page' : undefined
          }
        >
          Messages{' '}
          {messageNotices > 0 && (
            <span
              data-testid="messages-badge"
              className="nav-badge"
              aria-label={`${messageNotices} unread messages`}
            >
              {messageNotices}
            </span>
          )}
        </Link>
        <Link
          replace={tabs}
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
          replace={tabs}
          href="/settings"
          data-testid="settings-link"
          aria-current={
            path?.startsWith('/settings') || path === '/agents' || path === '/security'
              ? 'page'
              : undefined
          }
        >
          Settings
        </Link>
      </nav>
      {onYou && tabs ? (
        <button
          type="button"
          onClick={onYou}
          data-testid="you-button"
          className="profile-nav-link flex min-h-11 shrink-0 items-center gap-3 rounded-full px-2"
          aria-label={profile?.displayName ? `You, ${profile.displayName}` : 'You'}
          aria-haspopup="dialog"
          title="You: profile, posts and New post"
        >
          <span
            data-testid="display-name"
            className="max-w-32 truncate text-sm text-gray-700 dark:text-gray-200"
          >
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
        </button>
      ) : (
        <Link
          href={myPage}
          className="profile-nav-link flex min-h-11 shrink-0 items-center gap-3 rounded-full px-2"
          aria-label="Your profile"
          aria-current={heard && path === myPage ? 'page' : undefined}
        >
          <span
            data-testid="display-name"
            className="max-w-32 truncate text-sm text-gray-700 dark:text-gray-200"
          >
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
      )}
    </header>
  )
}
