'use client'

import Link from 'next/link'
import { useState, useRef, useEffect, type FormEvent } from 'react'
import { localpart, type HeardClient } from '@heard/core'
import { ViewTabs } from './view-tabs'
import { InviteDialog } from './invite-dialog'
import { HOME_VIEWS, HOME_VIEW_LABELS, type HomeView } from '@/lib/client/home-views'

export function HomeNavigation({
  view,
  onSelect,
  mediaOnly,
  onMediaOnlyChange,
  browseOpen,
  onBrowse,
  onShuffle,
}: {
  view: HomeView
  onSelect: (view: HomeView) => void
  mediaOnly: boolean
  onMediaOnlyChange: (checked: boolean) => void
  browseOpen: boolean
  onBrowse: () => void
  onShuffle: () => void
}) {
  return (
    <div className="herds-navigation">
      <ViewTabs
        label="Home views"
        views={HOME_VIEWS}
        labels={HOME_VIEW_LABELS}
        current={view}
        onSelect={onSelect}
        testId="home-view-tabs"
      />
      <div className="herds-navigation-tools" data-swipe-ignore="">
        {view === 'followed-mix' && (
          <button className="min-h-11 px-2 text-sm underline" onClick={onShuffle}>
            Shuffle
          </button>
        )}
        <label className="herds-media-only">
          <input
            type="checkbox"
            checked={mediaOnly}
            onChange={(e) => onMediaOnlyChange(e.target.checked)}
          />
          Media only
        </label>
        <button
          className="herds-browse-action"
          aria-expanded={browseOpen}
          aria-controls="people-directory"
          onClick={onBrowse}
        >
          <span className="herds-browse-chip heard-glass-action">Find people</span>
        </button>
      </div>
    </div>
  )
}

export function HomeDiscovery({
  heard,
  onClose,
}: {
  heard: HeardClient | null
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ user_id: string; display_name?: string }[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inviteOpen, setInviteOpen] = useState(false)
  const request = useRef(0)
  useEffect(
    () => () => {
      request.current += 1
    },
    [heard],
  )
  async function search(event: FormEvent) {
    event.preventDefault()
    const term = query.trim()
    if (!heard || !term) return
    const current = ++request.current
    setBusy(true)
    setError('')
    try {
      const response = await heard.matrix.searchUserDirectory({ term, limit: 20 })
      if (request.current !== current) return
      const ignored = new Set(heard.matrix.getIgnoredUsers())
      setResults(
        response.results.filter(
          (person) => person.user_id !== heard.userId && !ignored.has(person.user_id),
        ),
      )
    } catch {
      if (request.current === current) setError('Could not search people. Try again.')
    } finally {
      if (request.current === current) setBusy(false)
    }
  }
  return (
    <section id="people-directory" className="herds-directory" aria-label="Find people">
      <button className="herds-directory-close" aria-label="Close Find people" onClick={onClose}>
        ×
      </button>
      <div className="herds-directory-grid">
        <section className="herds-directory-owned">
          <h2 className="text-lg font-semibold">Invite someone</h2>
          <p className="my-2 text-sm text-gray-500">
            Bring family and friends to Heard with an invite link.
          </p>
          <button
            className="heard-glass-action min-h-11 px-4 text-sm"
            onClick={() => setInviteOpen(true)}
          >
            Invite someone
          </button>
        </section>
        <form onSubmit={search} role="search" className="herds-directory-search">
          <label htmlFor="people-search">Find people</label>
          <div className="mt-2 flex gap-2">
            <input
              id="people-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={100}
              placeholder="Search names or usernames"
              className="min-h-11 min-w-0 flex-1 rounded-full border bg-transparent px-3 text-base"
            />
            <button
              disabled={!heard || busy || !query.trim()}
              className="heard-glass-action min-h-11 px-4 text-sm disabled:opacity-50"
            >
              {busy ? 'Searching…' : 'Search'}
            </button>
          </div>
          <div aria-live="polite" className="mt-3">
            {error && <p role="alert">{error}</p>}
            {results?.length === 0 && (
              <p className="text-sm">No people found. Invite someone to join.</p>
            )}
            {results && (
              <ul className="flex flex-wrap gap-2">
                {results.map((person) => (
                  <li key={person.user_id}>
                    <Link
                      href={`/u/${encodeURIComponent(localpart(person.user_id))}`}
                      className="inline-flex min-h-11 items-center rounded-full border px-3 text-sm"
                    >
                      {person.display_name || localpart(person.user_id)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </form>
      </div>
      <InviteDialog heard={heard} open={inviteOpen} onClose={() => setInviteOpen(false)} />
    </section>
  )
}
