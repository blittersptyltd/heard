'use client'
import Link from 'next/link'
import { useState } from 'react'
import { localpart } from '@heard/core'
import { AppHeader } from '@/components/app-header'
import { useHeard } from '@/lib/client/use-heard'
import { postPath, setBookmark, refreshBookmarks, useBookmarks } from '@/lib/client/post-bookmarks'

export default function SavedPosts() {
  const { heard, error } = useHeard()
  const saved = useBookmarks(heard)
  const [message, setMessage] = useState('')
  return (
    <main className="home-shell">
      <AppHeader heard={heard} profile={null} />
      <section className="mx-auto w-full max-w-2xl px-4 py-8">
        <h1 className="mb-5 text-3xl font-semibold">Saved posts</h1>
        {error || saved?.error ? (
          <p role="alert">
            Could not load saved posts.{' '}
            {heard && (
              <button className="min-h-11 underline" onClick={() => refreshBookmarks(heard)}>
                Retry
              </button>
            )}
          </p>
        ) : !saved?.rows ? (
          <p>Loading…</p>
        ) : !saved.rows.length ? (
          <p>Your saved posts will appear here.</p>
        ) : (
          <ul className="divide-y divide-gray-500/20">
            {saved.rows.map((item) => (
              <li key={item.event_id} className="flex items-center justify-between gap-4 py-3">
                <Link className="min-w-0 py-2 underline" href={postPath(item)}>
                  {item.herd ? 'Herd post' : 'Post'} by {localpart(item.author)}
                  <span className="block text-xs">
                    Saved {new Date(item.saved_at).toLocaleString()}
                  </span>
                </Link>
                <button
                  className="min-h-11 underline"
                  onClick={async () => {
                    if (!heard) return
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
        )}
        <p role="status">{message}</p>
      </section>
    </main>
  )
}
