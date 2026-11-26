'use client'

import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import {
  followedPeople,
  followPublic,
  unfollowPublic,
  localpart,
  profileSocialLists,
  setPublicSocialLists,
  type HeardClient,
  type ProfilePerson,
} from '@heard/core'
import { useRoomsVersion } from '@/lib/client/use-heard'
import { Avatar } from './person'

export type RelationshipTab = 'Following' | 'Followers' | 'Connections'

export function RelationshipList({
  heard,
  people,
  following,
  onFollow,
  onDisconnect,
  onNavigate,
}: {
  heard: HeardClient | null
  people: ProfilePerson[]
  following: Set<string>
  onFollow: (userId: string, follow: boolean) => Promise<void>
  onDisconnect?: (userId: string) => Promise<void>
  onNavigate?: () => void
}) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const input = useId()
  const filtered = people.filter((person) =>
    `${person.name} ${person.userId}`.toLowerCase().includes(query.trim().toLowerCase()),
  )
  async function act(userId: string, action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(userId)
    setError('')
    try {
      await action()
    } catch {
      setError('Could not update this person. Please try again.')
    } finally {
      lock.current = false
      setBusy(null)
    }
  }
  return (
    <div>
      <label htmlFor={input} className="sr-only">
        Search people in this list
      </label>
      <input
        id={input}
        type="search"
        placeholder="Search names or usernames"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="my-3 min-h-11 w-full rounded-full border bg-transparent px-4 text-base"
      />
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
      {!filtered.length && (
        <p className="py-4 text-sm text-gray-500">
          {query ? 'No matching people.' : 'No one here yet.'}
        </p>
      )}
      <ul className="divide-y divide-gray-500/20">
        {filtered.map((person) => (
          <li key={person.userId} className="flex items-center gap-3 py-3">
            <Link
              onClick={onNavigate}
              href={`/u/${encodeURIComponent(localpart(person.userId))}`}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-3"
            >
              <Avatar
                heard={heard}
                userId={person.userId}
                mxc={person.avatarUrl}
                name={person.name}
              />
              <span className="min-w-0">
                <span className="block truncate font-medium">{person.name}</span>
                <span className="block truncate text-xs text-gray-500">
                  @{localpart(person.userId)}
                </span>
              </span>
            </Link>
            {person.userId !== heard?.userId && (
              <button
                type="button"
                disabled={busy !== null}
                aria-label={`${onDisconnect ? 'Disconnect' : following.has(person.userId) ? 'Unfollow' : 'Follow'} ${person.name}`}
                className="min-h-11 shrink-0 rounded-full border px-3 text-sm disabled:opacity-50"
                onClick={() => {
                  if (
                    onDisconnect &&
                    !window.confirm(
                      `Disconnect from ${person.name}? This ends private feed access and removes your direct chat from the chat list. Following stays unchanged.`,
                    )
                  )
                    return
                  void act(person.userId, () =>
                    onDisconnect
                      ? onDisconnect(person.userId)
                      : onFollow(person.userId, !following.has(person.userId)),
                  )
                }}
              >
                {busy === person.userId
                  ? 'Saving…'
                  : onDisconnect
                    ? 'Disconnect'
                    : following.has(person.userId)
                      ? 'Following'
                      : 'Follow'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ProfileRelationships({
  heard,
  userId,
  settings = false,
}: {
  heard: HeardClient
  userId: string
  settings?: boolean
}) {
  useRoomsVersion(heard)
  const self = userId === heard.userId
  const [social, setSocial] = useState<Awaited<ReturnType<typeof profileSocialLists>> | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [tab, setTab] = useState<RelationshipTab | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useEffect(() => {
    let active = true
    async function load() {
      try {
        const value = await profileSocialLists(heard.matrix, userId)
        if (active) {
          setSocial(value)
          setError('')
        }
      } catch {
        if (active) setError('Could not load these lists. Try again.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard, userId, refresh])
  useEffect(() => {
    if (tab && !dialog.current?.open) dialog.current?.showModal()
    if (!tab && dialog.current?.open) dialog.current.close()
  }, [tab])
  const mine = followedPeople(heard.matrix)
  const following = new Set(mine.map((person) => person.userId))
  const pending = new Set(self ? heard.pendingConnections().map((person) => person.userId) : [])
  const connections = self
    ? heard
        .connections()
        .filter(
          (person) =>
            !heard.matrix.isUserIgnored(person.userId) &&
            !pending.has(person.userId) &&
            person.inOurProfile &&
            !!person.theirProfileRoomId,
        )
        .map((person) => ({
          userId: person.userId,
          name: person.displayName || localpart(person.userId),
          avatarUrl: person.avatarUrl ?? null,
        }))
    : []
  const lists = {
    Following: self ? mine : (social?.following ?? []),
    Followers: social?.followers ?? [],
    Connections: connections,
  }
  const tabs: RelationshipTab[] = self
    ? ['Following', 'Followers', 'Connections']
    : social?.visible
      ? ['Following', 'Followers']
      : []
  async function toggleFollow(id: string, follow: boolean) {
    if (follow) await followPublic(heard.matrix, id)
    else await unfollowPublic(heard.matrix, id)
    setRefresh((value) => value + 1)
  }
  return (
    <div className={settings ? 'settings-relations' : 'mt-4'}>
      <div className="flex flex-wrap gap-x-4">
        {tabs.map((item) => (
          <button
            key={item}
            type="button"
            className="min-h-11 cursor-pointer rounded-sm text-sm underline decoration-current/50 underline-offset-4 hover:decoration-current hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current"
            aria-haspopup="dialog"
            onClick={() => {
              setTab(item)
              setRefresh((value) => value + 1)
            }}
          >
            <strong>{item === 'Followers' && !social ? '—' : lists[item].length}</strong> {item}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm">
          {error}{' '}
          <button className="min-h-11 underline" onClick={() => setRefresh((value) => value + 1)}>
            Retry
          </button>
        </p>
      )}
      {settings && self && (
        <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            disabled={saving || !social}
            checked={social?.visible ?? false}
            onChange={async (event) => {
              const enabled = event.target.checked
              setSaving(true)
              try {
                await setPublicSocialLists(heard.matrix, enabled)
                setRefresh((value) => value + 1)
              } catch {
                setError('Could not change list visibility. Please try again.')
              } finally {
                setSaving(false)
              }
            }}
          />{' '}
          Show following and followers on my public profile
        </label>
      )}
      {settings && (
        <p className="text-sm text-gray-500">
          Connections are private. Unfollowing only removes public posts from your Following feed.
        </p>
      )}
      <dialog
        ref={dialog}
        className="invite-dialog"
        aria-labelledby={title}
        onClose={() => setTab(null)}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={title} className="text-xl font-semibold">
            {tab}
          </h2>
          <button
            type="button"
            className="min-h-11 px-3 text-sm underline"
            onClick={() => setTab(null)}
          >
            Close
          </button>
        </div>
        <div className="flex flex-wrap gap-3">
          {tabs.map((item) => (
            <button
              key={item}
              type="button"
              className={`min-h-11 border-b-2 text-sm ${item === tab ? 'border-current font-semibold' : 'border-transparent'}`}
              aria-pressed={item === tab}
              onClick={() => setTab(item)}
            >
              {item} ({lists[item].length})
            </button>
          ))}
        </div>
        {tab && (
          <RelationshipList
            key={tab}
            heard={heard}
            people={lists[tab]}
            following={following}
            onFollow={toggleFollow}
            onNavigate={() => setTab(null)}
            onDisconnect={
              tab === 'Connections'
                ? async (id) => {
                    await heard.disconnectConnection(id)
                    setRefresh((value) => value + 1)
                  }
                : undefined
            }
          />
        )}
      </dialog>
    </div>
  )
}
