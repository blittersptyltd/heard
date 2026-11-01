'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { type HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { AppHeader } from '@/components/app-header'
import { PostList } from '@/components/post-list'
import { useFeed } from '@/lib/client/use-feed'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { UnverifiedDeviceBanner } from '@/components/unverified-device-banner'
import { BlockedNotices } from '@/components/blocked-notices'
import { handleOf } from '@/lib/client/profile'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { PostComposer } from '@/components/post-composer'
import { ViewTabs } from '@/components/view-tabs'
import { FeedSkeleton } from '@/components/feed-loading'
import { ownAudiences } from '@/lib/client/audiences'
import {
  HOME_VIEWS,
  HOME_VIEW_LABELS,
  HOME_VIEW_STORAGE_KEY,
  homeSwipe,
  homeViewPosts,
  isHomeView,
  homeRelationships,
  type HomeView,
} from '@/lib/client/home-views'
import { readStored, useMediaQuery, writeStored } from '@/lib/client/media-query'
import { SWIPE_QUERY, useFeedSwipe, type FeedSwipeDirection } from '@/lib/client/feed-swipe'

export default function HomePage() {
  const router = useRouter()
  // undefined = not read yet (server render / hydration), null = read and absent.
  const session = useSyncExternalStore(subscribeSession, loadSession, () => undefined)
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [state, setState] = useState<'starting' | 'ready' | 'failed'>('starting')
  const { posts } = useFeed(heard)
  const roomsVersion = useRoomsVersion(heard)
  const [view, setViewState] = useState<HomeView>(() => {
    if (typeof window === 'undefined') return 'main'
    const stored = readStored(HOME_VIEW_STORAGE_KEY)
    return isHomeView(stored) ? stored : 'main'
  })
  // Which way the last change went, for the slide (none with reduced motion).
  const [entered, setEntered] = useState<FeedSwipeDirection | null>(null)
  const phone = useMediaQuery(SWIPE_QUERY)

  const setView = (next: HomeView, from: FeedSwipeDirection | null = null) => {
    if (next === view) return
    setEntered(from ?? (HOME_VIEWS.indexOf(next) > HOME_VIEWS.indexOf(view) ? 'left' : 'right'))
    setViewState(next)
    writeStored(HOME_VIEW_STORAGE_KEY, next)
  }
  const swipe = useFeedSwipe({
    enabled: phone,
    onSwipe: (direction) => {
      const next = homeSwipe(view, direction)
      if (next) setView(next, direction)
    },
  })
  const shown = useMemo(() => {
    // Matrix mutates memberships in place, so recompute even without a new post.
    void roomsVersion
    return heard ? homeViewPosts(posts, view, heard.userId, homeRelationships(heard)) : []
  }, [heard, posts, view, roomsVersion])

  useEffect(() => {
    if (session === null) {
      router.replace('/login')
      return
    }
    if (!session) return
    let cancelled = false
    ensureStarted()
      .then(async (client) => {
        if (cancelled) return
        if (!client) {
          router.replace('/login')
          return
        }
        const own = await loadOwnProfile(client)
        if (cancelled) return
        if (!hasChosenName(own)) {
          router.replace('/welcome')
          return
        }
        // A named account always has a profile room; create it if something interrupted first run.
        if (!client.profileRoomId) await client.ensureProfileRoom(own.displayName ?? undefined)
        if (cancelled) return
        setHeard(client)
        setProfile(own)
        setState('ready')
      })
      .catch((err: unknown) => {
        console.error('home: session resume failed', err)
        if (!cancelled) setState('failed')
      })
    return () => {
      cancelled = true
    }
  }, [session, router])

  if (!session) return null

  return (
    <main className="home-shell">
      <AppHeader heard={heard} profile={profile} />
      <UnverifiedDeviceBanner heard={heard} />
      <BlockedNotices heard={heard} />
      <p data-testid="sync-state" className="sr-only">
        {state === 'ready' ? 'Connected' : state === 'failed' ? 'Could not connect' : 'Connecting…'}
      </p>
      <p className="sr-only" data-testid="user-id">
        {handleOf(session.userId)}
      </p>

      <div className="home-views" data-testid="home-views">
        <ViewTabs
          label="Home views"
          views={HOME_VIEWS}
          labels={HOME_VIEW_LABELS}
          current={view}
          onSelect={(next) => setView(next)}
          testId="home-view-tabs"
        />
        {/* Mobile posting lives on your profile; desktop keeps its tab-row action. */}
        {heard?.profileRoomId ? (
          <CreatePostDialog
            context="Your profile"
            testId="home-post"
            triggerClassName="home-post-button"
            triggerLabel="New post"
            label={
              <>
                <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4">
                  <path
                    d="M10 4v12M4 10h12"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
                Post
              </>
            }
          >
            {(close) => (
              <PostComposer heard={heard} audiences={ownAudiences(heard)} onPosted={close} />
            )}
          </CreatePostDialog>
        ) : null}
      </div>

      <div className="home-feed swipe-area" data-testid="home-feed" data-view={view} {...swipe}>
        {heard ? (
          <div key={view} className="swipe-view" data-entered={entered ?? undefined}>
            <PostList
              heard={heard}
              posts={shown}
              presentation="home"
              leading={
                view === 'main' ? undefined : (
                  <p className="home-view-note" data-testid="home-view-note">
                    {view === 'connections'
                      ? 'Posts from people you’re connected with.'
                      : 'Posts from people you follow.'}
                  </p>
                )
              }
            />
          </div>
        ) : state === 'failed' ? (
          <p role="status" className="p-6">
            Could not connect. Please reload to try again.
          </p>
        ) : (
          <div className="px-1 pt-1">
            <FeedSkeleton label="Loading your feed…" />
          </div>
        )}
      </div>
    </main>
  )
}
