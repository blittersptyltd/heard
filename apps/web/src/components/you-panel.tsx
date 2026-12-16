'use client'

import { useContentWarnings } from '@/lib/client/use-content-warnings'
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
import { when } from '@/components/post-list'

/** How many of your latest posts the panel lists before "Your profile". */
export const YOU_PANEL_POSTS = 3

/**
 * You, on phones: opened by a swipe right on Main feed or the avatar on Home and Herds. (Desktop's
 * avatar goes straight to your profile page.) Your profile, New post, your latest posts as links
 * to each post, Settings, and for operators Heard Operations.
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

/** One line of a latest post: its words, or what it carries when it has none. */
export function youPostSummary(
  post: Pick<HeardPost, 'body' | 'images' | 'videos' | 'contentWarning'>,
  warningsEnabled = true,
): string {
  if (warningsEnabled && post.contentWarning) return post.contentWarning
  const text = post.body.replace(/\s+/g, ' ').trim()
  if (text) return text
  const photos = post.images.length
  const videos = post.videos?.length ?? 0
  if (videos) return videos === 1 ? 'Video' : `${videos} videos`
  if (photos) return photos === 1 ? 'Photo' : `${photos} photos`
  return 'Post'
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
  posts: readonly Pick<
    HeardPost,
    'eventId' | 'originalId' | 'body' | 'images' | 'videos' | 'ts' | 'contentWarning'
  >[]
  operator: boolean
  composer: ReactNode
}) {
  const warningsEnabled = useContentWarnings(heard)
  const avatar = useMediaUrl(heard, avatarMxc, 96)
  const handle = handleOf(userId)
  const profilePath = `/u/${encodeURIComponent(localpart(userId))}`
  return (
    <div className="mt-4 flex flex-col gap-5">
      {/* Your profile, the swipe-right destination: tapping it opens the full profile page. */}
      <Link href={profilePath} className="you-profile-card" data-testid="you-profile-card">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gray-200 text-lg font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element -- object URL from authenticated media
            <img src={avatar} alt="" className="h-full w-full object-cover" />
          ) : (
            name.replace(/^@/, '').charAt(0).toUpperCase()
          )}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-lg font-semibold" data-testid="you-name">
            {name}
          </span>
          <span className="block truncate text-sm text-gray-600 dark:text-gray-400">
            {handle} · {connectionCount} {connectionCount === 1 ? 'connection' : 'connections'}
          </span>
        </span>
      </Link>
      {composer}
      <section aria-labelledby="you-posts-heading">
        <div className="flex items-baseline justify-between gap-3">
          <h3 id="you-posts-heading" className="text-sm font-semibold">
            Your latest posts
          </h3>
          {posts.length ? (
            <Link
              href={profilePath}
              className="text-sm text-gray-600 underline-offset-4 hover:underline dark:text-gray-400"
              data-testid="you-see-all"
            >
              See all
            </Link>
          ) : null}
        </div>
        {posts.length ? (
          <ul className="mt-2 flex flex-col gap-2" data-testid="you-posts">
            {posts.map((post) => (
              <li key={post.eventId}>
                <Link
                  href={`${profilePath}?post=${encodeURIComponent(post.originalId ?? post.eventId)}`}
                  className="you-post"
                  data-testid="you-post-link"
                >
                  <span className="you-post-text" data-testid="you-post-text">
                    {youPostSummary(post, warningsEnabled)}
                  </span>
                  <span className="you-post-meta">
                    {when(post.ts)}
                    {post.body.trim() && post.images.length
                      ? ` · ${post.images.length === 1 ? 'Photo' : `${post.images.length} photos`}`
                      : ''}
                  </span>
                </Link>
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
