'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { useMediaResource } from '@/lib/client/media'
import { localpart, type OwnProfile } from '@/lib/client/profile'
import { useMediaQuery } from '@/lib/client/media-query'
import { PageOptionsMenu, type PageOption } from './page-options-menu'
import { SWIPE_QUERY } from '@/lib/client/feed-swipe'

export function AppHeader({
  heard,
  profile,
  operator,
  viewNavigation,
  postAction,
  postHref,
  pageOptions,
  conversationAvatar,
}: {
  heard: HeardClient | null
  profile: OwnProfile | null
  /** Overrides the operator check (stories and tests). */
  operator?: boolean
  /** Feed navigation shares the mobile header and becomes a desktop subnav row. */
  viewNavigation?: ReactNode
  /** Contextual posting for herd feeds/pages; avatar always opens your profile. */
  postAction?: ReactNode
  postHref?: string
  /** Mobile page options, displayed immediately before the profile controls. */
  conversationAvatar?: ReactNode
  pageOptions?: PageOption[]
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
  const userId = heard?.userId ?? profile?.userId
  const myPage = userId ? `/u/${encodeURIComponent(localpart(userId))}` : '/home'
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
    <header className={`app-header${viewNavigation ? ' app-header-with-views' : ''}`}>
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
      {viewNavigation && <div className="app-view-navigation">{viewNavigation}</div>}
      <div className="app-header-actions">
        <div
          className="profile-nav-link profile-post-control"
          role="group"
          aria-label={
            tabs && pageOptions?.length
              ? 'Page options, your profile and create'
              : 'Your profile and create'
          }
        >
          {tabs && pageOptions?.length ? (
            <PageOptionsMenu key={path} options={pageOptions} />
          ) : null}
          {conversationAvatar}
          <Link
            href={myPage}
            data-testid="profile-link"
            className="profile-post-avatar"
            aria-label="Your profile"
            aria-current={heard && path === myPage ? 'page' : undefined}
          >
            <span data-testid="display-name" className="sr-only">
              {profile?.displayName ?? profile?.userId ?? ''}
            </span>
            <HeaderAvatar heard={heard} profile={profile} />
          </Link>
          {postAction ?? (
            <Link
              href={postHref ?? `${myPage}?compose=1`}
              data-testid="profile-post"
              className="profile-post-action"
              aria-label={`Post as ${profile?.displayName ?? profile?.userId ?? 'yourself'}`}
              aria-haspopup="dialog"
              title={postHref?.startsWith('/g/') ? 'New herd post' : 'New post'}
            >
              <span aria-hidden="true" className="text-2xl leading-none">
                +
              </span>
            </Link>
          )}
        </div>
      </div>
    </header>
  )
}

function HeaderAvatar({
  heard,
  profile,
}: {
  heard: HeardClient | null
  profile: OwnProfile | null
}) {
  const { url, loading } = useMediaResource(heard, profile?.avatarUrl ?? null, 96, true)
  const [settled, setSettled] = useState<{ url: string; failed: boolean } | null>(null)
  const imageReady = !!url && settled?.url === url
  const pending = !profile || loading || (!!url && !imageReady)
  const initial = (profile?.displayName || profile?.userId || '')
    .replace(/^@/, '')
    .charAt(0)
    .toUpperCase()
  return (
    <span className="profile-avatar-image" aria-busy={pending}>
      {url && !(imageReady && settled?.failed) && (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated object URL
        <img
          src={url}
          alt=""
          className={imageReady ? 'avatar-ready' : 'avatar-pending'}
          onLoad={() => setSettled({ url, failed: false })}
          onError={() => setSettled({ url, failed: true })}
        />
      )}
      {pending ? (
        <span className="spinner" role="status" aria-label="Loading profile photo" />
      ) : !url || settled?.failed ? (
        initial
      ) : null}
    </span>
  )
}
