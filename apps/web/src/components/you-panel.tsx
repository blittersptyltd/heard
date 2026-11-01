'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { connections, type HeardClient, type HeardPost } from '@heard/core'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { OperationsLink, useIsOperator } from '@/components/operations-link'
import { PostComposer } from '@/components/post-composer'
import { SidePanel } from '@/components/side-panel'
import { ownAudiences } from '@/lib/client/audiences'
import { useMediaUrl } from '@/lib/client/media'
import { handleOf, localpart, type OwnProfile } from '@/lib/client/profile'
import { useFeed } from '@/lib/client/use-feed'

/** How many of your latest posts the panel lists before "Your profile". */
export const YOU_PANEL_POSTS = 3

/**
 * You: opened by the avatar button anywhere on Home and Herds, or a swipe right on Main feed.
 * Your profile, New post, your latest posts, Settings, and for operators Heard Operations.
 */
export function YouPanel({
  heard,
  profile,
  open,
  onClose,
  operator,
}: {
  heard: HeardClient | null
  profile: OwnProfile | null
  open: boolean
  onClose: () => void
  /** Overrides the operator check (stories and tests). */
  operator?: boolean
}) {
  return (
    <SidePanel open={open} title="You" onClose={onClose} testId="you-panel">
      {heard ? <YouPanelBody heard={heard} profile={profile} operator={operator} /> : null}
    </SidePanel>
  )
}

function YouPanelBody({
  heard,
  profile,
  operator,
}: {
  heard: HeardClient
  profile: OwnProfile | null
  operator?: boolean
}) {
  const { posts } = useFeed(heard)
  const mine = posts.filter((post) => post.author === heard.userId).slice(0, YOU_PANEL_POSTS)
  const detected = useIsOperator(operator === undefined ? heard : null)
  return (
    <YouPanelContent
      heard={heard}
      name={profile?.displayName ?? handleOf(heard.userId)}
      userId={heard.userId}
      avatarMxc={profile?.avatarUrl ?? null}
      connectionCount={connections(heard.matrix).length}
      posts={mine}
      operator={operator ?? detected}
      composer={
        heard.profileRoomId ? (
          <CreatePostDialog
            context="Your profile"
            label="New post"
            testId="you-new-post"
            triggerClassName="you-new-post"
          >
            {(close) => (
              <PostComposer heard={heard} audiences={ownAudiences(heard)} onPosted={close} />
            )}
          </CreatePostDialog>
        ) : null
      }
    />
  )
}

/** The panel's contents, separate from data loading so stories and tests can render it. */
export function YouPanelContent({
  heard,
  name,
  userId,
  avatarMxc,
  connectionCount,
  posts,
  operator,
  composer,
}: {
  heard: HeardClient | null
  name: string
  userId: string
  avatarMxc: string | null
  connectionCount: number
  posts: readonly Pick<HeardPost, 'eventId' | 'body' | 'images'>[]
  operator: boolean
  composer: ReactNode
}) {
  const avatar = useMediaUrl(heard, avatarMxc, 96)
  const handle = handleOf(userId)
  const profilePath = `/u/${encodeURIComponent(localpart(userId))}`
  return (
    <div className="mt-4 flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 text-lg font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- object URL from authenticated media
            <img src={avatar} alt="" className="h-full w-full object-cover" />
          ) : (
            name.replace(/^@/, '').charAt(0).toUpperCase()
          )}
        </span>
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold" data-testid="you-name">
            {name}
          </p>
          <p className="truncate text-sm text-gray-600 dark:text-gray-400">
            {handle} · {connectionCount} {connectionCount === 1 ? 'connection' : 'connections'}
          </p>
        </div>
      </div>
      {composer}
      <section aria-labelledby="you-posts-heading">
        <h3 id="you-posts-heading" className="text-sm font-semibold">
          Your posts
        </h3>
        {posts.length ? (
          <ul className="mt-2 space-y-2 text-sm" data-testid="you-posts">
            {posts.map((post) => (
              <li
                key={post.eventId}
                className="line-clamp-3 rounded-xl border border-gray-200 p-3 [overflow-wrap:anywhere] dark:border-gray-800"
              >
                {post.body || (post.images.length ? 'Photo' : 'Post')}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            Nothing yet. Your posts show here.
          </p>
        )}
      </section>
      <nav aria-label="You" className="flex flex-col gap-1 text-sm">
        <Link href={profilePath} className="you-panel-link" data-testid="you-profile-link">
          Your profile
        </Link>
        <Link href="/settings" className="you-panel-link" data-testid="you-settings-link">
          Settings
        </Link>
        {operator ? <OperationsLink labelled testId="you-operations-link" /> : null}
      </nav>
    </div>
  )
}
