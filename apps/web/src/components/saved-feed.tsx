'use client'

import Link from 'next/link'
import { useState } from 'react'
import { localpart, type HeardClient, type HeardPost } from '@heard/core'
import {
  postPath,
  refreshBookmarks,
  setBookmark,
  useBookmarks,
  type Bookmark,
} from '@/lib/client/post-bookmarks'
import { mediaOnlyPosts, filterAccounts, useAccountFilter } from '@/lib/client/herd-feed'
import { PostList } from './post-list'
import { FeedSkeleton } from './feed-loading'

export function SavedPostLinks({ heard, items }: { heard: HeardClient; items: Bookmark[] }) {
  const [message, setMessage] = useState('')
  return (
    <>
      <ul className="divide-y divide-gray-500/20">
        {items.map((item) => (
          <li key={item.event_id} className="flex items-center justify-between gap-4 py-3">
            <Link className="min-w-0 py-2 underline" href={postPath(item)}>
              {item.herd ? 'Community post' : 'Post'} by {localpart(item.author)}
              <span className="block text-xs">
                Saved {new Date(item.saved_at).toLocaleString()}
              </span>
            </Link>
            <button
              className="min-h-11 underline"
              onClick={async () => {
                try {
                  await setBookmark(heard, item, false)
                  setMessage('')
                } catch {
                  setMessage('Could not remove saved post. Try again.')
                }
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <p role="status">{message}</p>
    </>
  )
}

export function SavedFeed({
  heard,
  posts,
  herd,
  mediaOnly,
  humanOnly,
  hideAutomated = false,
  loading = false,
}: {
  heard: HeardClient
  posts: HeardPost[]
  herd: boolean
  mediaOnly: boolean
  humanOnly: boolean
  hideAutomated?: boolean
  loading?: boolean
}) {
  const saved = useBookmarks(heard)
  const excluded = useAccountFilter(heard, humanOnly, hideAutomated)
  if (saved?.error)
    return (
      <p role="alert" className="p-4">
        Could not load saved posts.{' '}
        <button className="min-h-11 underline" onClick={() => refreshBookmarks(heard)}>
          Retry
        </button>
      </p>
    )
  if (!saved?.rows || loading) return <FeedSkeleton label="Loading saved posts…" />
  const byId = new Map(posts.map((post) => [post.originalId ?? post.eventId, post]))
  const available: HeardPost[] = []
  const missing: Bookmark[] = []
  for (const bookmark of saved.rows) {
    if (bookmark.herd !== herd) continue
    const post = byId.get(bookmark.event_id)
    if (
      post &&
      (post.roomId === bookmark.room_id ||
        (!bookmark.herd && post.originalId === bookmark.event_id)) &&
      post.author === bookmark.author
    )
      available.push(post)
    else if (!mediaOnly && !excluded(bookmark.author)) missing.push(bookmark)
  }
  const authors = filterAccounts(available, excluded)
  const matches = mediaOnly ? mediaOnlyPosts(authors) : authors
  if (!matches.length && !missing.length)
    return (
      <p role="status" className="p-4 text-sm">
        {mediaOnly || humanOnly || hideAutomated
          ? 'No saved posts match these filters.'
          : herd
            ? 'Community posts you save will appear here.'
            : 'People posts you save will appear here.'}
      </p>
    )
  return (
    <PostList
      heard={heard}
      posts={matches}
      presentation="home"
      roomIds={[]}
      incomplete={missing.length > 0}
      leading={
        missing.length > 0 && (
          <div className="rounded-2xl border p-4">
            <h2 className="font-medium">Saved post links</h2>
            <SavedPostLinks heard={heard} items={missing} />
          </div>
        )
      }
    />
  )
}
