'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type UIEvent } from 'react'
import { type HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { AppHeader } from '@/components/app-header'
import { PostList } from '@/components/post-list'
import { useFeed } from '@/lib/client/use-feed'
import { UnverifiedDeviceBanner } from '@/components/unverified-device-banner'
import { BlockedNotices } from '@/components/blocked-notices'
import { handleOf } from '@/lib/client/profile'
import { CreatePostDialog } from '@/components/create-post-dialog'
import { PostComposer } from '@/components/post-composer'
import { ViewTabs } from '@/components/view-tabs'
import { YouPanel } from '@/components/you-panel'
import { ownAudiences } from '@/lib/client/audiences'
import {
  HOME_VIEWS,
  HOME_VIEW_LABELS,
  HOME_VIEW_STORAGE_KEY,
  homeSwipe,
  homeViewPosts,
  isHomeView,
  roomAudience,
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
  const [view, setViewState] = useState<HomeView>(() => {
    if (typeof window === 'undefined') return 'main'
    const stored = readStored(HOME_VIEW_STORAGE_KEY)
    return isHomeView(stored) ? stored : 'main'
  })
  // Which way the last change went, for the slide (none with reduced motion).
  const [entered, setEntered] = useState<FeedSwipeDirection | null>(null)
  const [youOpen, setYouOpen] = useState(false)
  const phone = useMediaQuery(SWIPE_QUERY)
  // Phones: the tabs and Post prompt tuck away while scrolling down the feed and come back on
  // the way up (as on X and Threads), so posts get the full height.
  const [tucked, setTucked] = useState(false)
  const lastScroll = useRef(0)
  const onFeedScroll = (event: UIEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    if (!target.classList?.contains('feed-scroll')) return
    const top = target.scrollTop
    const delta = top - lastScroll.current
    lastScroll.current = top
    if (top < 40) setTucked(false)
    else if (delta > 4) setTucked(true)
    else if (delta < -8) setTucked(false)
  }
  const setView = (next: HomeView, from: FeedSwipeDirection | null = null) => {
    if (next === view) return
    setEntered(from ?? (HOME_VIEWS.indexOf(next) > HOME_VIEWS.indexOf(view) ? 'left' : 'right'))
    setViewState(next)
    setTucked(false)
    lastScroll.current = 0
    writeStored(HOME_VIEW_STORAGE_KEY, next)
  }
  const swipe = useFeedSwipe({
    enabled: phone && !youOpen,
    onSwipe: (direction) => {
      const next = homeSwipe(view, direction)
      if (next === 'you') setYouOpen(true)
      else if (next) setView(next, direction)
    },
  })
  const shown = useMemo(
    () => (heard ? homeViewPosts(posts, view, heard.userId, roomAudience(heard)) : []),
    [heard, posts, view],
  )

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
      <AppHeader heard={heard} profile={profile} onYou={() => setYouOpen(true)} />
      <UnverifiedDeviceBanner heard={heard} />
      <BlockedNotices heard={heard} />
      <p data-testid="sync-state" className="sr-only">
        {state === 'ready' ? 'Connected' : state === 'failed' ? 'Could not connect' : 'Connecting…'}
      </p>
      <p className="sr-only" data-testid="user-id">
        {handleOf(session.userId)}
      </p>

      <div
        className="home-views"
        data-testid="home-views"
        data-tucked={phone && tucked && !youOpen ? '' : undefined}
      >
        <ViewTabs
          label="Home views"
          views={HOME_VIEWS}
          labels={HOME_VIEW_LABELS}
          current={view}
          onSelect={(next) => setView(next)}
          testId="home-view-tabs"
        />
        {/* Posting is always above the fold and never needs a swipe. */}
        {heard?.profileRoomId ? (
          <CreatePostDialog
            context="Your profile"
            testId="home-post"
            triggerClassName="home-post-prompt"
            label={
              <>
                <span>What’s on your mind?</span>
                <span className="home-post-prompt-action">Post</span>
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
                      ? 'Connections only: end-to-end encrypted posts from the people you’re connected with.'
                      : 'Public posts from the people you follow.'}
                  </p>
                )
              }
            />
          </div>
        ) : (
          <p role="status" className="p-6">
            {state === 'failed'
              ? 'Could not connect. Please reload to try again.'
              : 'Loading your feed…'}
          </p>
        )}
      </div>
      <YouPanel heard={heard} profile={profile} open={youOpen} onClose={() => setYouOpen(false)} />
    </main>
  )
}
