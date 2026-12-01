'use client'
import { AppHeader } from '@/components/app-header'
import { useHeard } from '@/lib/client/use-heard'
import { SavedPostLinks } from '@/components/saved-feed'
import { refreshBookmarks, useBookmarks } from '@/lib/client/post-bookmarks'

export default function SavedPosts() {
  const { heard, error } = useHeard()
  const saved = useBookmarks(heard)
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
          heard && <SavedPostLinks heard={heard} items={saved.rows} />
        )}
      </section>
    </main>
  )
}
