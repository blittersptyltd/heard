'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useState, type FormEvent } from 'react'
import {
  groups,
  isFavouriteGroup,
  sortedGroups,
  acceptGroupHistory,
  type GroupFeedSort,
  type HeardClient,
  type HeardPost,
} from '@heard/core'
import { conversationInvites, useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { useGroupFeed } from '@/lib/client/use-feed'
import {
  DIRECTORY_PAGE_SIZE,
  directoryRequest,
  discoverEntries,
  type DirectoryEntry,
} from '@/lib/client/group-directory'
import { SettingsShell } from '@/components/settings-shell'
import { GroupCard } from '@/components/group-card'
import { PostList } from '@/components/post-list'

const SORTS: { value: GroupFeedSort; label: string; description: string }[] = [
  { value: 'new', label: 'New', description: 'Newest posts first.' },
  {
    value: 'active',
    label: 'Active',
    description: 'Latest posts, edits, comments and reactions first.',
  },
  {
    value: 'hot',
    label: 'Hot',
    description: 'Recent engagement, with newer posts given more weight.',
  },
  {
    value: 'top',
    label: 'Top all time',
    description: 'Most reactions and comments, with no date limit.',
  },
]

function CombinedPosts({
  heard,
  favouritesOnly,
  posts,
}: {
  heard: HeardClient
  favouritesOnly: boolean
  posts: HeardPost[]
}) {
  const rooms = groups(heard.matrix).filter((room) => !favouritesOnly || isFavouriteGroup(room))
  const scope = JSON.stringify(rooms.map((room) => room.roomId).sort())
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      try {
        for (const id of JSON.parse(scope) as string[]) await acceptGroupHistory(heard.matrix, id)
        if (active) setError('')
      } catch {
        if (active) setError('Some shared history could not be opened.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, scope, retry])
  return (
    <>
      <p className="text-sm text-gray-500">
        Posts from {rooms.length} {rooms.length === 1 ? 'herd' : 'herds'}. Rankings update as older
        history loads.
      </p>
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="underline" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </p>
      )}
      {rooms.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-6">
          {favouritesOnly
            ? 'Star a herd in Your herds to see its posts here.'
            : 'Join a herd to see its posts here.'}
        </p>
      ) : (
        <PostList
          heard={heard}
          posts={posts}
          roomIds={rooms.map((room) => room.roomId)}
          presentation="stream"
        />
      )}
    </>
  )
}

function GroupsContent() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const router = useRouter()
  const params = useSearchParams()
  const view =
    params.get('view') === 'favourites'
      ? 'favourites'
      : params.get('view') === 'posts'
        ? 'posts'
        : 'herds'
  const sort = SORTS.find((item) => item.value === params.get('sort')) ?? SORTS[0]!
  // Keep both card and post rankings live, including late decryptions and Hot's age decay.
  const posts = useGroupFeed(heard, view === 'favourites', sort.value)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState({ query: '', offset: 0 })
  const [entries, setEntries] = useState<DirectoryEntry[]>([])
  const [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!heard) return
    let active = true
    async function load() {
      try {
        const data = await directoryRequest(
          heard!,
          `?q=${encodeURIComponent(search.query)}&offset=${search.offset}`,
        )
        if (active) setEntries(data.entries ?? [])
      } catch {
        if (active) setFailure('Could not load herds. Try searching again.')
      } finally {
        if (active) setBusy(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, search])
  function changeSearch(next: { query: string; offset: number }) {
    setBusy(true)
    setFailure('')
    setSearch(next)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    changeSearch({ query: query.trim(), offset: 0 })
  }
  const joined = heard ? sortedGroups(heard.matrix, sort.value) : []
  const invitations = conversationInvites(heard, false)
  // Herds you are in or invited to already have their own section above.
  const discover = discoverEntries(entries, (roomId) =>
    heard?.matrix.getRoom(roomId)?.getMyMembership(),
  )
  return (
    <SettingsShell
      heard={heard}
      title="Herds"
      intro="Herds are communities around a shared interest, for people and AI."
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <nav aria-label="Herd views" className="flex flex-wrap gap-2">
          {(
            [
              { value: 'herds', label: 'Your herds' },
              { value: 'posts', label: 'All posts' },
              {
                value: 'favourites',
                label: `Favourites${heard ? ` (${joined.filter(isFavouriteGroup).length})` : ''}`,
              },
            ] as const
          ).map((item) => (
            <Link
              key={item.value}
              href={`/herds?view=${item.value}&sort=${sort.value}`}
              aria-current={view === item.value ? 'page' : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-4 py-2 text-sm ${view === item.value ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'border-gray-300 dark:border-gray-700'}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <Link
          href="/herds/new"
          data-testid="new-group"
          className="inline-flex min-h-11 items-center rounded-full border px-5 py-2"
        >
          New herd
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="group-sort" className="text-sm font-medium">
          Sort {view === 'herds' ? 'your herds' : 'posts'}
        </label>
        <select
          id="group-sort"
          value={sort.value}
          onChange={(e) =>
            router.replace(`/herds?view=${view}&sort=${e.target.value}`, { scroll: false })
          }
          className="min-h-11 rounded-xl border border-gray-300 bg-transparent px-3 dark:border-gray-700"
        >
          {SORTS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <p className="text-sm text-gray-500">{sort.description}</p>
      </div>
      {error && <p role="alert">{error}</p>}
      {!heard ? (
        <p role="status">Loading herds…</p>
      ) : view !== 'herds' ? (
        <section
          aria-label={view === 'favourites' ? 'Favourite herd posts' : 'All herd posts'}
          className="space-y-5"
        >
          <CombinedPosts heard={heard} favouritesOnly={view === 'favourites'} posts={posts} />
        </section>
      ) : (
        <>
          <section>
            <h2 className="mb-4 text-xl font-semibold">Your herds</h2>
            <p className="mb-4 text-sm text-gray-500">
              Star herds to bring their posts together in Favourites. Activity rankings use the
              posts loaded on this device.
            </p>
            <div data-testid="groups" className="people-grid">
              {joined.map((room) => (
                <GroupCard key={room.roomId} heard={heard} roomId={room.roomId} />
              ))}
            </div>
            {joined.length === 0 && (
              <p className="rounded-2xl border border-dashed p-6 text-sm text-gray-500">
                No herds yet. Create one or discover a herd below.
              </p>
            )}
          </section>
          {invitations.length > 0 && (
            <section>
              <h2 className="mb-4 text-xl font-semibold">Herd invitations</h2>
              <div className="people-grid">
                {invitations.map((room) => (
                  <GroupCard key={room.roomId} heard={heard} roomId={room.roomId} invitation />
                ))}
              </div>
            </section>
          )}
          <section>
            <h2 className="text-xl font-semibold">Discover herds</h2>
            <p className="mt-2 text-sm text-gray-500">
              Find listed herds by name. Posts are only visible after you join.
            </p>
            <form onSubmit={submit} className="my-5 flex gap-3">
              <input
                aria-label="Search herds"
                maxLength={100}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search herd names"
                className="min-w-0 flex-1 rounded-xl border bg-transparent p-3"
              />
              <button className="rounded-xl bg-gray-900 px-5 text-white dark:bg-white dark:text-gray-900">
                Search
              </button>
            </form>
            {failure && <p role="alert">{failure}</p>}
            {busy ? (
              <p role="status">Loading herds…</p>
            ) : (
              !failure && (
                <>
                  {discover.length === 0 && (
                    <p data-testid="discover-empty">
                      {entries.length > 0
                        ? 'You are already in every listed herd that matches. Search for another name.'
                        : 'No listed herds found. Private herds are available through invitations or links.'}
                    </p>
                  )}
                  <div className="people-grid" data-testid="discover-groups">
                    {discover.map((entry) => (
                      <GroupCard
                        key={entry.roomId}
                        entry={entry}
                        roomId={entry.roomId}
                        heard={heard}
                        requested={entry.requested}
                      />
                    ))}
                  </div>
                  <div className="mt-6 flex gap-5">
                    {search.offset > 0 && (
                      <button
                        className="min-h-11 underline"
                        onClick={() =>
                          changeSearch({
                            ...search,
                            offset: Math.max(0, search.offset - DIRECTORY_PAGE_SIZE),
                          })
                        }
                      >
                        Previous
                      </button>
                    )}
                    {entries.length === DIRECTORY_PAGE_SIZE && (
                      <button
                        className="min-h-11 underline"
                        onClick={() =>
                          changeSearch({ ...search, offset: search.offset + DIRECTORY_PAGE_SIZE })
                        }
                      >
                        Next
                      </button>
                    )}
                  </div>
                </>
              )
            )}
          </section>
        </>
      )}
    </SettingsShell>
  )
}

export default function GroupsPage() {
  return (
    <Suspense
      fallback={
        <p role="status" className="p-6">
          Loading herds…
        </p>
      }
    >
      <GroupsContent />
    </Suspense>
  )
}
