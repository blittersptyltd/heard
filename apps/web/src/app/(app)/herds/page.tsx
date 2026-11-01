'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useState } from 'react'
import {
  acceptGroupHistory,
  groups,
  HERD_FEED_FILTERS,
  HERD_FEED_FILTER_LABELS,
  isHerdFeedFilter,
  type HerdFeedFilter,
} from '@heard/core'
import { conversationInvites, useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import {
  directoryRequest,
  discoverEntries,
  type DirectoryEntry,
} from '@/lib/client/group-directory'
import { useHerdFeed, useHerdFollows } from '@/lib/client/herd-feed'
import { AppHeader } from '@/components/app-header'
import { HerdLinkContext, PostList } from '@/components/post-list'
import { HerdsFeedHeader } from '@/components/herds-feed-header'
import { HerdDetailsPanel, type HerdDetailsTarget } from '@/components/herd-details-panel'
import { YouPanel } from '@/components/you-panel'
import { SidePanel } from '@/components/side-panel'
import { ViewTabs } from '@/components/view-tabs'
import { FeedSkeleton } from '@/components/feed-loading'
import { nextInCycle } from '@/lib/client/home-views'
import { useMediaQuery } from '@/lib/client/media-query'
import { SWIPE_QUERY, useFeedSwipe } from '@/lib/client/feed-swipe'

/** The herd of the post a touch started on, from the post's data-event-id. */
function herdUnder(
  target: EventTarget | null,
  posts: readonly { eventId: string; roomId: string; herdName?: string }[],
  nameOf: (roomId: string) => string | undefined,
): HerdDetailsTarget | null {
  const eventId =
    target instanceof Element
      ? target.closest<HTMLElement>('[data-event-id]')?.dataset.eventId
      : undefined
  const post = eventId ? posts.find((p) => p.eventId === eventId) : undefined
  if (!post) return null
  return { roomId: post.roomId, name: nameOf(post.roomId) || post.herdName || 'Herd' }
}

const newSeed = () => Math.random().toString(36).slice(2, 10)
const filterHref = (filter: HerdFeedFilter) =>
  filter === 'all' ? '/herds' : `/herds?filter=${filter}`

/**
 * Herds: one feed of posts from every public herd and the herds you are in, with filters for
 * finding topics. Public herd posts come from the server; your herds are read and decrypted on
 * this device. Each herd's card (picture, Follow, profile) is the top of its own page.
 */
function HerdsContent() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const params = useSearchParams()
  const requested = params.get('filter')
  const filter: HerdFeedFilter = isHerdFeedFilter(requested) ? requested : 'all'
  const [seed, setSeed] = useState(newSeed)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const { followed, setFollow } = useHerdFollows(heard)
  const router = useRouter()
  const [youOpen, setYouOpen] = useState(false)
  const [details, setDetails] = useState<HerdDetailsTarget | null>(null)
  // Phones: New herd, filters, Your herds and Find herds live in this panel, not atop the feed.
  const [herdsOpen, setHerdsOpen] = useState(false)
  const phone = useMediaQuery(SWIPE_QUERY)
  const { posts, loading, error: feedError } = useHerdFeed(heard, filter, seed, followed)
  // A new object each time, so searching the same name again refreshes the results.
  const [search, setSearch] = useState({ query: '' })
  const [entries, setEntries] = useState<DirectoryEntry[]>([])
  const [searching, setSearching] = useState(true)
  const [searchError, setSearchError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const joined = heard ? groups(heard.matrix) : []
  const scope = JSON.stringify(joined.map((room) => room.roomId).sort())

  useEffect(() => {
    if (!heard) return
    let active = true
    void loadOwnProfile(heard).then((p) => {
      if (active) setProfile(p)
    })
    return () => {
      active = false
    }
  }, [heard])

  // Open shared history in herds we joined, so older encrypted posts decrypt into the feed.
  useEffect(() => {
    if (!heard) return
    let active = true
    async function load() {
      try {
        for (const id of JSON.parse(scope) as string[]) await acceptGroupHistory(heard!.matrix, id)
        if (active) setHistoryError('')
      } catch {
        if (active) setHistoryError('Some herd history could not be opened yet.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, scope])

  useEffect(() => {
    if (!heard) return
    let active = true
    directoryRequest(heard, `?q=${encodeURIComponent(search.query)}&offset=0`)
      .then((data) => {
        if (!active) return
        setEntries(data.entries ?? [])
        setSearchError('')
      })
      .catch(() => {
        if (active) setSearchError('Could not search herds. Try again.')
      })
      .finally(() => {
        if (active) setSearching(false)
      })
    return () => {
      active = false
    }
  }, [heard, search])

  const nameOf = (roomId: string) => heard?.matrix.getRoom(roomId)?.name || undefined
  const swipe = useFeedSwipe({
    enabled: phone && !youOpen && !details && !herdsOpen,
    onSwipe: (direction, start) => {
      if (direction === 'left') {
        router.replace(filterHref(nextInCycle(HERD_FEED_FILTERS, filter)), { scroll: false })
        return
      }
      // Right on a post: that herd's details. Right anywhere else: the Herds panel.
      const herd = herdUnder(start.target, posts, nameOf)
      if (herd) setDetails(herd)
      else setHerdsOpen(true)
    },
  })
  const membership = (roomId: string) => heard?.matrix.getRoom(roomId)?.getMyMembership()
  const discover = discoverEntries(entries, membership)
  const invitations = conversationInvites(heard, false)
  const herdsHeader = (
    <HerdsFeedHeader
      compact={phone}
      onPick={() => setHerdsOpen(false)}
      filter={filter}
      followCount={followed.size}
      yourHerds={joined.map((room) => ({
        roomId: room.roomId,
        name: room.name || 'Herd',
      }))}
      invitations={invitations.map((room) => ({
        roomId: room.roomId,
        name: room.name || 'Herd',
        note: 'Invitation',
      }))}
      results={discover.map((entry) => ({
        roomId: entry.roomId,
        name: entry.name,
        ...(entry.requested ? { note: 'Request sent' } : {}),
      }))}
      searched={search.query}
      allJoined={entries.length > 0 && discover.length === 0}
      searching={searching}
      searchError={searchError}
      onSearch={(query) => {
        setSearching(true)
        setSearch({ query })
      }}
      onShuffle={() => setSeed(newSeed())}
    />
  )
  const empty =
    filter === 'followed' || filter === 'followed-mix'
      ? followed.size === 0
        ? 'Join a herd or follow a public one to see its posts here.'
        : 'No recent posts from the herds you follow.'
      : filter === 'random'
        ? 'No posts in the last two weeks. Try Latest.'
        : filter === 'liked'
          ? 'Posts you like show here, most recent first.'
          : filter === 'trending'
            ? 'Nothing other people liked or commented on this week. Try All or Latest.'
            : 'No herd posts yet. Join a public herd or create one.'

  return (
    <main className="home-shell group-shell herds-shell">
      <AppHeader heard={heard} profile={profile} onYou={() => setYouOpen(true)} />
      {phone ? null : (
        // Phones announce through the dots' ViewTabs instead.
        <p className="sr-only" aria-live="polite" data-testid="view-announcement">
          {HERD_FEED_FILTER_LABELS[filter]}, {HERD_FEED_FILTERS.indexOf(filter) + 1} of{' '}
          {HERD_FEED_FILTERS.length}
        </p>
      )}
      {(error || feedError || historyError) && (
        <p role="alert" className="p-4 text-sm">
          {error || feedError || historyError}
        </p>
      )}
      {heard ? (
        <div className="home-feed swipe-area" data-testid="herds-feed" {...swipe}>
          <HerdLinkContext.Provider value={(roomId, name) => setDetails({ roomId, name })}>
            <PostList
              key={filter}
              heard={heard}
              posts={posts}
              roomIds={joined.map((room) => room.roomId)}
              presentation="home"
              loading={loading}
              leading={
                <>
                  {phone ? (
                    <div className="herds-compact" data-testid="herds-compact">
                      <ViewTabs
                        label="Herd feed filters"
                        views={HERD_FEED_FILTERS}
                        labels={HERD_FEED_FILTER_LABELS}
                        current={filter}
                        onSelect={(next) => router.replace(filterHref(next), { scroll: false })}
                        testId="herd-view-tabs"
                      />
                      <button
                        type="button"
                        className="herds-menu-button"
                        data-testid="herds-menu"
                        aria-label="Herds: filters, your herds, find and new"
                        onClick={() => setHerdsOpen(true)}
                      >
                        <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4">
                          <circle
                            cx="8.5"
                            cy="8.5"
                            r="5"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                          />
                          <path
                            d="M12.5 12.5 L17 17"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                          />
                        </svg>
                        Herds
                      </button>
                    </div>
                  ) : (
                    herdsHeader
                  )}
                  {!loading && posts.length === 0 ? (
                    <p
                      data-testid="herd-feed-empty"
                      className="mt-3 rounded-2xl border border-dashed p-5 text-sm"
                    >
                      {empty}
                    </p>
                  ) : null}
                </>
              }
            />
          </HerdLinkContext.Provider>
        </div>
      ) : (
        <div className="px-1 pt-1">
          <FeedSkeleton label="Loading herds…" />
        </div>
      )}
      {/* Phones only, as on Home: desktop's avatar links to your profile page. */}
      <YouPanel
        heard={heard}
        profile={profile}
        open={phone && youOpen}
        onClose={() => setYouOpen(false)}
      />
      <SidePanel
        open={phone && herdsOpen}
        title="Herds"
        onClose={() => setHerdsOpen(false)}
        testId="herds-panel"
      >
        {herdsHeader}
      </SidePanel>
      <HerdDetailsPanel
        heard={heard}
        herd={details}
        following={details ? followed.has(details.roomId) : false}
        onFollow={(follow) => (details ? setFollow(details.roomId, follow) : Promise.resolve())}
        onClose={() => setDetails(null)}
      />
    </main>
  )
}

export default function HerdsPage() {
  return (
    <Suspense
      fallback={
        <div className="px-4 pt-20">
          <FeedSkeleton label="Loading herds…" />
        </div>
      }
    >
      <HerdsContent />
    </Suspense>
  )
}
