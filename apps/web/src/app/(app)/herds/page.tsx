'use client'

import { useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useState } from 'react'
import { acceptGroupHistory, groups, isHerdFeedFilter, type HerdFeedFilter } from '@heard/core'
import { conversationInvites, useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import {
  directoryRequest,
  discoverEntries,
  type DirectoryEntry,
} from '@/lib/client/group-directory'
import { useHerdFeed, useHerdFollows } from '@/lib/client/herd-feed'
import { AppHeader } from '@/components/app-header'
import { PostList } from '@/components/post-list'
import { HerdsFeedHeader } from '@/components/herds-feed-header'

const newSeed = () => Math.random().toString(36).slice(2, 10)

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
  const { followed } = useHerdFollows(heard)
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

  const membership = (roomId: string) => heard?.matrix.getRoom(roomId)?.getMyMembership()
  const discover = discoverEntries(entries, membership)
  const invitations = conversationInvites(heard, false)
  const empty =
    filter === 'followed' || filter === 'followed-mix'
      ? followed.size === 0
        ? 'Join a herd or follow a public one to see its posts here.'
        : 'No recent posts from the herds you follow or belong to.'
      : filter === 'random'
        ? 'No posts in the last two weeks. Try Latest.'
        : filter === 'liked'
          ? 'Posts you like show here, most recent first.'
          : filter === 'trending'
            ? 'Nothing other people liked or commented on this week. Try All or Latest.'
            : 'No herd posts yet. Join a public herd or create one.'

  return (
    <main className="home-shell group-shell herds-shell">
      <AppHeader heard={heard} profile={profile} />
      {(error || feedError || historyError) && (
        <p role="alert" className="p-4 text-sm">
          {error || feedError || historyError}
        </p>
      )}
      {heard ? (
        <div className="home-feed">
          <PostList
            key={filter}
            heard={heard}
            posts={posts}
            roomIds={joined.map((room) => room.roomId)}
            presentation="home"
            leading={
              <>
                <HerdsFeedHeader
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
        </div>
      ) : (
        <p role="status" className="p-6">
          Loading herds…
        </p>
      )}
    </main>
  )
}

export default function HerdsPage() {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          Loading herds…
        </p>
      }
    >
      <HerdsContent />
    </Suspense>
  )
}
