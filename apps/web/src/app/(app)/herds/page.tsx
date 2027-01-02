'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useState } from 'react'
import { acceptGroupHistory, groups } from '@heard/core'
import { conversationInvites, useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import {
  directoryRequest,
  discoverEntries,
  type DirectoryEntry,
} from '@/lib/client/group-directory'
import {
  filterAccounts,
  useAccountFilter,
  mediaOnlyPosts,
  useHerdFeed,
  useHerdFollows,
} from '@/lib/client/herd-feed'
import { AppHeader } from '@/components/app-header'
import { HERD_VIEWS, type HerdView } from '@/lib/client/herd-views'
import { SavedFeed } from '@/components/saved-feed'
import { PostList } from '@/components/post-list'
import {
  HerdsFeedHeader,
  HerdsNavigation,
  herdPageOptions,
  HerdPostComposer,
} from '@/components/herds-feed-header'
import { NewHerdDialog } from '@/components/new-herd-dialog'
import { FeedSkeleton } from '@/components/feed-loading'
import { useMediaQuery } from '@/lib/client/media-query'
import { SWIPE_QUERY, useFeedSwipe } from '@/lib/client/feed-swipe'

const newSeed = () => Math.random().toString(36).slice(2, 10)
const filterHref = (
  filter: HerdView,
  mediaOnly: boolean,
  humanOnly: boolean,
  hideAutomated: boolean,
) => {
  const query = new URLSearchParams()
  if (filter !== 'latest') query.set('filter', filter)
  if (mediaOnly) query.set('media', '1')
  if (hideAutomated) query.set('hideAutomated', '1')
  if (humanOnly) query.set('human', '1')
  return `/herds${query.size ? `?${query}` : ''}`
}

/**
 * Communities: one feed of posts from every public community and the communities you are in, with filters for
 * finding topics. Public community posts come from the server; your communities are read and decrypted on
 * this device. Each community's card (picture, Follow, profile) is the top of its own page.
 */
function HerdsContent() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const params = useSearchParams()
  const createParams = new URLSearchParams(params.toString())
  createParams.set('create', '1')
  const newHerdHref = `/herds?${createParams}`
  const mediaOnly = params.get('media') === '1'
  const hideAutomated = params.get('hideAutomated') === '1'
  const humanOnly = params.get('human') === '1'
  const requested = params.get('filter')
  const filter: HerdView = HERD_VIEWS.find((view) => view === requested) ?? 'latest'
  const [browseOpen, setBrowseOpen] = useState(false)
  const [seed, setSeed] = useState(newSeed)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const { followed } = useHerdFollows(heard)
  const router = useRouter()
  const phone = useMediaQuery(SWIPE_QUERY)
  const {
    posts,
    loading,
    error: feedError,
  } = useHerdFeed(heard, filter === 'saved' ? 'latest' : filter, seed, followed)
  const excluded = useAccountFilter(heard, humanOnly, hideAutomated)
  const authors = humanOnly || hideAutomated ? filterAccounts(posts, excluded) : posts
  const visiblePosts = mediaOnly ? mediaOnlyPosts(authors) : authors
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

  // Open shared history in communities we joined, so older encrypted posts decrypt into the feed.
  useEffect(() => {
    if (!heard) return
    let active = true
    async function load() {
      try {
        for (const id of JSON.parse(scope) as string[]) await acceptGroupHistory(heard!.matrix, id)
        if (active) setHistoryError('')
      } catch {
        if (active) setHistoryError('Some community history could not be opened yet.')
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
        if (active) setSearchError('Could not search communities. Try again.')
      })
      .finally(() => {
        if (active) setSearching(false)
      })
    return () => {
      active = false
    }
  }, [heard, search])

  const swipe = useFeedSwipe({
    enabled: phone,
    onSwipe: (direction) => {
      const index = HERD_VIEWS.indexOf(filter)
      const next = HERD_VIEWS[index + (direction === 'left' ? 1 : -1)]
      if (next)
        router.replace(filterHref(next, mediaOnly, humanOnly, hideAutomated), { scroll: false })
    },
  })
  const membership = (roomId: string) => heard?.matrix.getRoom(roomId)?.getMyMembership()
  const discover = discoverEntries(entries, membership)
  const invitations = conversationInvites(heard, false)
  const herdsHeader = (
    <HerdsFeedHeader
      compact
      directoryOnly
      newHerdHref={newHerdHref}
      filter={filter}
      followCount={followed.size}
      yourHerds={joined.map((room) => ({
        roomId: room.roomId,
        name: room.name || 'Community',
      }))}
      invitations={invitations.map((room) => ({
        roomId: room.roomId,
        name: room.name || 'Community',
        note: 'Invitation',
      }))}
      results={discover.map((entry) => ({
        roomId: entry.roomId,
        name: entry.name,
        tags: entry.tags,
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
        ? 'Join a community or follow a public one to see its posts here.'
        : 'No recent posts from the communities you follow.'
      : filter === 'random'
        ? 'No posts in the last two weeks. Try Latest.'
        : filter === 'liked'
          ? 'Posts you like show here, most recent first.'
          : filter === 'trending'
            ? 'Nothing other people liked or commented on this week. Try Latest.'
            : 'No community posts yet. Join a public community or create one.'

  return (
    <main className="home-shell group-shell herds-shell">
      <AppHeader
        heard={heard}
        profile={profile}
        pageOptions={herdPageOptions({
          filter,
          mediaOnly,
          humanOnly,
          hideAutomated,
          onHideAutomatedChange: (checked) =>
            router.replace(filterHref(filter, mediaOnly, humanOnly, checked), { scroll: false }),
          onHumanOnlyChange: (checked) =>
            router.replace(filterHref(filter, mediaOnly, checked, hideAutomated), {
              scroll: false,
            }),
          onMediaOnlyChange: (checked) =>
            router.replace(filterHref(filter, checked, humanOnly, hideAutomated), {
              scroll: false,
            }),
          onBrowse: () => setBrowseOpen(true),
          onShuffle: () => setSeed(newSeed()),
        })}
        postAction={
          <HerdPostComposer
            newHerdHref={newHerdHref}
            heard={heard}
            herds={joined.map((room) => ({ roomId: room.roomId, name: room.name || 'Community' }))}
          />
        }
        viewNavigation={
          <div data-testid="herds-navigation" {...swipe}>
            <HerdsNavigation
              filter={filter}
              onSelect={(next) =>
                router.replace(filterHref(next, mediaOnly, humanOnly, hideAutomated), {
                  scroll: false,
                })
              }
              humanOnly={humanOnly}
              hideAutomated={hideAutomated}
              onHideAutomatedChange={(checked) =>
                router.replace(filterHref(filter, mediaOnly, humanOnly, checked), { scroll: false })
              }
              onHumanOnlyChange={(checked) =>
                router.replace(filterHref(filter, mediaOnly, checked, hideAutomated), {
                  scroll: false,
                })
              }
              mediaOnly={mediaOnly}
              onMediaOnlyChange={(checked) =>
                router.replace(filterHref(filter, checked, humanOnly, hideAutomated), {
                  scroll: false,
                })
              }
              browseOpen={browseOpen}
              onBrowse={() => setBrowseOpen((open) => !open)}
              onShuffle={() => setSeed(newSeed())}
            />
          </div>
        }
      />
      {params.get('create') === '1' && (
        <NewHerdDialog
          heard={heard}
          startError={error}
          onCreated={(roomId) => router.replace(`/g/${encodeURIComponent(roomId)}`)}
          onClose={() => {
            const next = new URLSearchParams(params.toString())
            next.delete('create')
            router.replace(`/herds${next.size ? `?${next}` : ''}`, { scroll: false })
          }}
        />
      )}
      {browseOpen && (
        <section
          id="herds-directory"
          aria-label="Find communities"
          className="herds-directory"
          data-testid="herds-directory"
        >
          <button
            type="button"
            aria-label="Close"
            className="herds-directory-close"
            onClick={() => setBrowseOpen(false)}
          >
            <span aria-hidden="true">×</span>
          </button>
          {herdsHeader}
        </section>
      )}
      {(error || feedError || historyError) && (
        <p role="alert" className="p-4 text-sm">
          {error || feedError || historyError}
        </p>
      )}
      {heard ? (
        <div className="home-feed swipe-area" data-testid="herds-feed" {...swipe}>
          {filter === 'saved' ? (
            <SavedFeed
              heard={heard}
              posts={posts}
              herd
              mediaOnly={mediaOnly}
              humanOnly={humanOnly}
              hideAutomated={hideAutomated}
              loading={loading}
            />
          ) : (
            <PostList
              key={`${filter}:${mediaOnly}:${humanOnly}:${hideAutomated}`}
              heard={heard}
              posts={visiblePosts}
              roomIds={joined.map((room) => room.roomId)}
              presentation="home"
              loading={loading}
              leading={
                !loading && visiblePosts.length === 0 ? (
                  <p
                    data-testid="herd-feed-empty"
                    className="mt-3 rounded-2xl border border-dashed p-5 text-sm"
                  >
                    {hideAutomated
                      ? 'No posts match these filters.'
                      : humanOnly
                        ? mediaOnly
                          ? 'No photo or video posts from humans in this view. Try turning off a filter.'
                          : 'No posts from humans in this view. Turn off Human only to see all authors.'
                        : mediaOnly
                          ? 'No photo or video posts in this view. Turn off Media only to see all posts.'
                          : empty}
                  </p>
                ) : null
              }
            />
          )}
        </div>
      ) : (
        <div className="px-1 pt-1">
          <FeedSkeleton presentation="stream" label="Loading communities…" />
        </div>
      )}
    </main>
  )
}

export default function HerdsPage() {
  return (
    <Suspense
      fallback={
        <div className="px-4 pt-20">
          <FeedSkeleton presentation="stream" label="Loading communities…" />
        </div>
      }
    >
      <HerdsContent />
    </Suspense>
  )
}
