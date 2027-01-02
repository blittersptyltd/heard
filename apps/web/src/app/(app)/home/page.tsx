'use client'

import { welcomeProgress, launchProgress, resumeStep, standalone } from '@/lib/client/welcome-steps'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { type HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { HomePostAction } from '@/components/home-post-action'
import { AppHeader } from '@/components/app-header'
import { useFediverseFollowing } from '@/components/fediverse-following'
import { usePublicReposts } from '@/lib/client/public-reposts'
import { followedPeople, localpart, repostsEnabled } from '@heard/core'
import { SavedFeed } from '@/components/saved-feed'
import { PostList } from '@/components/post-list'
import { profilePreviewPlan, warmProfilePreviews } from '@/lib/client/profile-previews'
import { useFeed, useFeedSync } from '@/lib/client/use-feed'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { UnverifiedDeviceBanner } from '@/components/unverified-device-banner'
import { BlockedNotices } from '@/components/blocked-notices'
import { handleOf } from '@/lib/client/profile'
import { HomeNavigation, HomeDiscovery } from '@/components/home-discovery'
import { latestPosts } from '@/lib/client/profile-frequency'
import { filterAccounts, useAccountFilter, mediaOnlyPosts } from '@/lib/client/herd-feed'
import { FeedRefresh, FeedSkeleton } from '@/components/feed-loading'
import {
  HOME_VIEWS,
  HOME_VIEW_STORAGE_KEY,
  homeSwipe,
  homeViewPosts,
  isHomeView,
  homeRelationships,
  homeFeedItems,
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
  const previews = useMemo(() => (heard ? profilePreviewPlan() : null), [heard])
  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (heard && previews && !connection?.saveData) warmProfilePreviews(heard, posts, previews)
  }, [heard, posts, previews])
  const sync = useFeedSync(heard)
  const remoteFeed = useFediverseFollowing(heard)
  const roomsVersion = useRoomsVersion(heard)

  const [mediaOnly, setMediaOnly] = useState(false)
  const [hideAutomated, setHideAutomated] = useState(false)
  const [humanOnly, setHumanOnly] = useState(false)
  const [browseOpen, setBrowseOpen] = useState(
    () =>
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('find') === 'people',
  )
  const [seed, setSeed] = useState(() => Math.random().toString(36))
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
  const boosts = usePublicReposts(
    heard
      ? [
          localpart(heard.userId),
          ...followedPeople(heard.matrix)
            .filter((p) => !heard.matrix.isUserIgnored(p.userId))
            .map((p) => localpart(p.userId)),
        ]
      : [],
  )
  const shown = useMemo(() => {
    // Matrix mutates memberships in place, so recompute even without a new post.
    void roomsVersion
    return heard
      ? homeViewPosts(
          [...posts, ...boosts],
          view === 'saved' ? 'main' : view,
          heard.userId,
          homeRelationships(heard),
          {
            remotePosts: view === 'saved' ? undefined : remoteFeed?.posts,
            showReposts: (source) => repostsEnabled(heard.matrix, source),
            items:
              view === 'trending' || view === 'liked' || view === 'followed-mix'
                ? homeFeedItems(heard, posts)
                : [],
            seed,
          },
        )
      : []
  }, [heard, posts, boosts, view, roomsVersion, seed, remoteFeed])

  const excluded = useAccountFilter(heard, humanOnly, hideAutomated)
  const authors = humanOnly || hideAutomated ? filterAccounts(shown, excluded) : shown
  const eligible = mediaOnly ? mediaOnlyPosts(authors) : authors
  const visiblePosts = heard && view === 'main' ? latestPosts(eligible, heard) : eligible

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
        const installed = standalone()
        const [own, progress] = await Promise.all([
          loadOwnProfile(client),
          installed ? launchProgress(client) : welcomeProgress(client),
        ])
        if (cancelled) return
        const needsName = !hasChosenName(own) && !(progress && own.displayName?.trim())
        if (needsName || (installed && resumeStep(progress, true) !== 'profile')) {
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

  const pending = sync && sync !== 'live' && view !== 'saved' ? sync : null
  const checkingEmptyFeed = pending === 'checking' && visiblePosts.length === 0
  const refresh = pending && !checkingEmptyFeed ? <FeedRefresh state={pending} /> : null

  return (
    <main className="home-shell">
      <AppHeader
        heard={heard}
        profile={profile}
        postAction={
          <HomePostAction
            key={session.userId}
            heard={heard}
            name={profile?.displayName ?? session.userId}
            failed={state === 'failed'}
          />
        }
        pageOptions={[
          {
            id: 'media-only',
            label: 'Media only',
            checked: mediaOnly,
            onSelect: () => setMediaOnly(!mediaOnly),
          },
          {
            id: 'human-only',
            label: 'Human only',
            checked: humanOnly,
            onSelect: () => setHumanOnly(!humanOnly),
          },
          {
            id: 'hide-automated',
            label: 'Hide automated accounts',
            checked: hideAutomated,
            onSelect: () => setHideAutomated(!hideAutomated),
          },
          { id: 'find-people', label: 'Find people', onSelect: () => setBrowseOpen(!browseOpen) },
        ]}
        viewNavigation={
          <div className="home-views" data-testid="home-views" {...swipe}>
            <HomeNavigation
              view={view}
              onSelect={(next) => setView(next)}
              mediaOnly={mediaOnly}
              onMediaOnlyChange={setMediaOnly}
              humanOnly={humanOnly}
              hideAutomated={hideAutomated}
              onHumanOnlyChange={setHumanOnly}
              onHideAutomatedChange={setHideAutomated}
              browseOpen={browseOpen}
              onBrowse={() => setBrowseOpen(!browseOpen)}
              onShuffle={() => setSeed(Math.random().toString(36))}
            />
            {!phone && refresh}
          </div>
        }
      />
      {phone && refresh}
      {browseOpen && <HomeDiscovery heard={heard} onClose={() => setBrowseOpen(false)} />}
      <UnverifiedDeviceBanner heard={heard} />
      <BlockedNotices heard={heard} />
      <p data-testid="sync-state" className="sr-only">
        {state === 'ready' ? 'Connected' : state === 'failed' ? 'Could not connect' : 'Connecting…'}
      </p>
      <p className="sr-only" data-testid="user-id">
        {handleOf(session.userId)}
      </p>

      <div className="home-feed swipe-area" data-testid="home-feed" data-view={view} {...swipe}>
        {heard ? (
          <div key={view} className="swipe-view" data-entered={entered ?? undefined}>
            {view === 'saved' ? (
              <SavedFeed
                heard={heard}
                posts={shown}
                herd={false}
                mediaOnly={mediaOnly}
                humanOnly={humanOnly}
                hideAutomated={hideAutomated}
              />
            ) : (
              <PostList
                heard={heard}
                posts={visiblePosts}
                presentation="home"
                loading={checkingEmptyFeed}
                incomplete={Boolean(pending)}
              />
            )}
          </div>
        ) : state === 'failed' ? (
          <p role="status" className="p-6">
            Could not connect. Please reload to try again.
          </p>
        ) : (
          <div className="h-full overflow-hidden px-1 pt-1">
            <FeedSkeleton label="Loading your feed…" />
          </div>
        )}
      </div>
    </main>
  )
}
