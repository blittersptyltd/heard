'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { unseenNotificationCount, type HeardClient } from '@heard/core'
import { HeardMark } from '@/components/heard-mark'
import { conversationInvites, useRoomsVersion } from '@/lib/client/use-heard'
import { useMediaUrl } from '@/lib/client/media'
import { localpart, type OwnProfile } from '@/lib/client/profile'
import { PostComposer } from './post-composer'
import { ownAudiences } from '@/lib/client/audiences'

export function AppHeader({
  heard,
  profile,
}: {
  heard: HeardClient | null
  profile: OwnProfile | null
}) {
  useRoomsVersion(heard)
  const path = usePathname()
  const router = useRouter()
  const composer = useRef<HTMLDialogElement>(null)
  const [composing, setComposing] = useState(false)
  useEffect(() => {
    if (composing) {
      composer.current?.showModal()
      composer.current?.querySelector('textarea')?.focus()
    }
  }, [composing])
  const navigation = useRef<HTMLElement>(null)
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
  const unseen = heard
    ? unseenNotificationCount(heard.matrix) + heard.connectionRequests().length
    : 0
  const messageRequests = conversationInvites(heard, true).length
  const groupRequests = conversationInvites(heard, false).length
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
      <nav ref={navigation} aria-label="Main navigation" className="app-nav">
        <Link href="/home" aria-current={path === '/home' ? 'page' : undefined}>
          Home
        </Link>
        <Link
          href="/discover/ai"
          aria-label="Discover AI"
          aria-current={path === '/discover/ai' ? 'page' : undefined}
        >
          Discover
        </Link>
        <Link
          href="/connections"
          data-testid="people-link"
          aria-current={path === '/connections' || path === '/invites' ? 'page' : undefined}
        >
          People
          {heard && heard.connectionRequests().length > 0 && (
            <span className="nav-badge" aria-label="Connection requests">
              {heard.connectionRequests().length}
            </span>
          )}
        </Link>
        <Link
          href="/groups"
          data-testid="groups-link"
          aria-current={path?.startsWith('/groups') || path?.startsWith('/g/') ? 'page' : undefined}
        >
          Groups{' '}
          {groupRequests > 0 && (
            <span className="nav-badge" aria-label={`${groupRequests} group invitations`}>
              {groupRequests}
            </span>
          )}
        </Link>
        <Link
          href="/messages"
          data-testid="messages-link"
          aria-current={path === '/messages' || path?.startsWith('/dm/') ? 'page' : undefined}
        >
          Messages{' '}
          {messageRequests > 0 && (
            <span className="nav-badge" aria-label={`${messageRequests} message requests`}>
              {messageRequests}
            </span>
          )}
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
          aria-current={
            path?.startsWith('/settings') ||
            path === '/welcome' ||
            path === '/agents' ||
            path === '/security'
              ? 'page'
              : undefined
          }
        >
          Settings
        </Link>
      </nav>
      {heard?.profileRoomId && (
        <button
          type="button"
          data-testid="create-post"
          className="create-post-action inline-flex min-h-11 shrink-0 items-center rounded-full border border-gray-400/40 px-4 text-sm"
          onClick={() => setComposing(true)}
          aria-haspopup="dialog"
        >
          Create a post
        </button>
      )}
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
      <dialog
        ref={composer}
        className="post-composer-dialog"
        aria-labelledby="create-post-title"
        onClose={() => setComposing(false)}
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id="create-post-title" className="text-xl font-semibold">
            Create a post
          </h2>
          <button
            type="button"
            className="min-h-11 rounded-full border px-4"
            onClick={() => composer.current?.close()}
          >
            Close
          </button>
        </div>
        {composing && heard && (
          <PostComposer
            heard={heard}
            audiences={ownAudiences(heard)}
            onPosted={() => {
              composer.current?.close()
              if (path !== '/home') router.push('/home')
            }}
          />
        )}
      </dialog>
    </header>
  )
}
