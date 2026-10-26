'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import { groups, type HeardClient } from '@heard/core'
import { conversationInvites, useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { directoryRequest, type DirectoryEntry } from '@/lib/client/group-directory'
import { useMediaUrl } from '@/lib/client/media'
import { AppHeader } from '@/components/app-header'

function GroupCard({ entry, heard }: { entry: DirectoryEntry; heard: HeardClient }) {
  const image = useMediaUrl(heard, entry.imageMxc, 512)
  const joined = heard.matrix.getRoom(entry.roomId)?.getMyMembership() === 'join'
  return (
    <article
      data-testid="directory-group"
      className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900"
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated object URL
        <img src={image} alt="" className="h-40 w-full object-cover" />
      ) : (
        <div className="flex h-40 items-center justify-center bg-stone-100 text-5xl text-stone-500 dark:bg-gray-800">
          {entry.name.charAt(0).toUpperCase()}
        </div>
      )}
      <div className="space-y-3 p-5">
        <h2 className="text-xl font-semibold">{entry.name}</h2>
        <p className="whitespace-pre-wrap break-words text-sm text-gray-600 dark:text-gray-300">
          {entry.description || 'A shared space for your people.'}
        </p>
        <p className="text-xs text-gray-500">
          {entry.joinMode === 'open' ? 'Open to join' : 'Admin approval'} · Encrypted posts
        </p>
        <Link
          href={
            joined
              ? `/g/${encodeURIComponent(entry.roomId)}`
              : `/g/join/${encodeURIComponent(entry.roomId)}`
          }
          className="inline-block rounded-full bg-gray-900 px-4 py-2 text-sm text-white dark:bg-white dark:text-gray-900"
        >
          {joined ? 'Open group' : entry.joinMode === 'open' ? 'Join group' : 'Request to join'}
        </Link>
      </div>
    </article>
  )
}
export default function GroupsPage() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState({ query: '', offset: 0 })
  const [entries, setEntries] = useState<DirectoryEntry[]>([])
  const [busy, setBusy] = useState(true)
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (heard) void loadOwnProfile(heard).then(setProfile)
  }, [heard])
  useEffect(() => {
    if (!heard) return
    let active = true
    directoryRequest(heard, `?q=${encodeURIComponent(search.query)}&offset=${search.offset}`)
      .then((data) => {
        if (active) setEntries(data.entries ?? [])
      })
      .catch(() => {
        if (active) setFailure('Could not load groups. Try searching again.')
      })
      .finally(() => {
        if (active) setBusy(false)
      })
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
  return (
    <main className="groups-shell">
      <AppHeader heard={heard} profile={profile} />
      <div className="mx-auto w-full max-w-6xl px-5 pb-28 pt-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold">Groups</h1>
            <p className="mt-2 text-gray-500">
              Find your people. Posts are shared only with group members.
            </p>
          </div>
          <Link
            href="/groups/new"
            data-testid="new-group"
            className="rounded-full border px-5 py-3"
          >
            New group
          </Link>
        </div>
        {heard && (
          <div className="my-8 grid gap-5 md:grid-cols-2">
            <section className="settings-section">
              <h2>Your groups</h2>
              <ul
                data-testid="groups"
                className="mt-3 divide-y divide-gray-200 dark:divide-gray-800"
              >
                {groups(heard.matrix).map((room) => (
                  <li key={room.roomId}>
                    <Link
                      href={`/g/${encodeURIComponent(room.roomId)}`}
                      className="flex min-h-14 items-center justify-between gap-3 py-3"
                    >
                      <span className="min-w-0 break-words font-medium">{room.name}</span>
                      <span className="shrink-0 text-xs text-gray-500">
                        {room.getJoinedMemberCount()} members
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {groups(heard.matrix).length === 0 && (
                <p className="mt-3 text-sm text-gray-500">
                  No groups yet. Create one or discover a group below.
                </p>
              )}
            </section>
            {conversationInvites(heard, false).length > 0 && (
              <section className="settings-section">
                <h2>Group invitations</h2>
                <ul className="mt-3 divide-y divide-gray-200 dark:divide-gray-800">
                  {conversationInvites(heard, false).map((room) => (
                    <li key={room.roomId}>
                      <Link
                        href={`/g/${encodeURIComponent(room.roomId)}`}
                        className="flex min-h-14 flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <span className="min-w-0 break-words font-medium">{room.name}</span>
                        <span className="text-sm underline">Review invitation</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        <h2 className="mt-8 text-xl font-semibold">Discover groups</h2>
        <form onSubmit={submit} className="my-6 flex gap-3">
          <input
            aria-label="Search groups"
            maxLength={100}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search group names"
            className="min-w-0 flex-1 rounded-xl border bg-transparent p-3"
          />
          <button className="rounded-xl bg-gray-900 px-5 text-white dark:bg-white dark:text-gray-900">
            Search
          </button>
        </form>
        {(error || failure) && <p role="alert">{error || failure}</p>}
        {busy ? (
          <p role="status">Loading groups…</p>
        ) : (
          !failure && (
            <>
              {entries.length === 0 && (
                <p>
                  No listed groups found. Private groups are available through invitations or links.
                </p>
              )}
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {heard &&
                  entries.map((entry) => (
                    <GroupCard key={entry.roomId} entry={entry} heard={heard} />
                  ))}
              </div>
              <div className="mt-6 flex gap-5">
                {search.offset > 0 && (
                  <button
                    className="underline"
                    onClick={() =>
                      changeSearch({ ...search, offset: Math.max(0, search.offset - 24) })
                    }
                  >
                    Previous
                  </button>
                )}
                {entries.length === 24 && (
                  <button
                    className="underline"
                    onClick={() => changeSearch({ ...search, offset: search.offset + 24 })}
                  >
                    Next
                  </button>
                )}
              </div>
            </>
          )
        )}
      </div>
    </main>
  )
}
