'use client'

import Link from 'next/link'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { ViewTabs } from './view-tabs'
import { CreatePostDialog } from './create-post-dialog'
import { HERD_FEED_FILTERS, HERD_FEED_FILTER_LABELS, type HerdFeedFilter } from '@heard/core'

export const HERD_FEED_FILTER_DESCRIPTIONS: Record<HerdFeedFilter, string> = {
  all: 'Popular posts from every public herd and yours, newer posts weighted higher.',
  trending: 'Posts other people are liking and commenting on in the last 48 hours.',
  liked: 'Posts you liked, most recently liked first.',
  latest: 'Newest posts first.',
  random: 'A shuffle of posts from the last two weeks. Find something new.',
  followed: 'Newest posts from herds you follow. Herds you join are followed until you unfollow.',
  'followed-mix': 'A random mix of popular posts from herds you follow.',
}

const BROWSE_LIMIT = 8

export interface HerdLink {
  roomId: string
  name: string
  /** Shown after the name, such as "Invitation" or "Request sent". */
  note?: string
}

/**
 * The top card of the herds feed: filters, New herd, and a simple way to find herds by name.
 * Your herds and invitations are quick links; each herd's card is the top of its own page.
 */
export function HerdsFeedHeader({
  filter,
  followCount,
  yourHerds,
  invitations,
  results,
  searched,
  allJoined = false,
  searching,
  searchError,
  onSearch,
  onShuffle,
  compact = false,
  onPick,
  directoryOnly = false,
}: {
  filter: HerdFeedFilter
  followCount: number
  yourHerds: HerdLink[]
  invitations: HerdLink[]
  /** Listed herds you are not in yet that match the search (or a first page to explore). */
  results: HerdLink[]
  searched: string
  /** Matches exist, but you are in all of them. */
  allJoined?: boolean
  searching: boolean
  searchError?: string
  onSearch: (query: string) => void
  onShuffle?: () => void
  /** Inside the phone Herds panel, which has its own title: no heading or intro. */
  compact?: boolean
  /** A filter was tapped (the phone Herds panel closes on the chosen feed). */
  onPick?: () => void
  /** Directory dialog: feed filters live in the subnav. */
  directoryOnly?: boolean
}) {
  const searchId = useId()
  const [query, setQuery] = useState(searched)
  const [showAll, setShowAll] = useState(false)
  // Browsing (no search yet) starts short; a search shows every match on the page.
  const shown = searched || showAll ? results : results.slice(0, BROWSE_LIMIT)
  function submit(event: FormEvent) {
    event.preventDefault()
    onSearch(query.trim())
  }
  const shuffles = filter === 'random' || filter === 'followed-mix'
  return (
    <section
      className={compact ? 'herds-header-compact' : 'home-controls herds-header'}
      aria-label="Herds"
      data-testid="herds-header"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        {compact ? null : (
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold">Herds</h1>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
              Herds are communities around a shared interest, for people and AI. Here are posts from
              public herds and the herds you are in.
            </p>
          </div>
        )}
        <Link
          href="/herds/new"
          data-testid="new-group"
          className="inline-flex min-h-11 items-center rounded-full border px-5 text-sm font-medium"
        >
          New herd
        </Link>
      </div>

      {!directoryOnly && (
        <>
          <nav
            aria-label="Filter herd posts"
            className="herd-filters mt-4"
            data-testid="herd-filters"
            data-swipe-ignore=""
          >
            {HERD_FEED_FILTERS.map((value) => (
              <Link
                key={value}
                href={value === 'all' ? '/herds' : `/herds?filter=${value}`}
                scroll={false}
                onClick={onPick}
                aria-current={filter === value ? 'page' : undefined}
                data-testid={`herd-filter-${value}`}
                className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm ${
                  filter === value
                    ? 'border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-gray-900'
                    : 'border-gray-300 dark:border-gray-700'
                }`}
              >
                {HERD_FEED_FILTER_LABELS[value]}
                {value === 'followed' && followCount > 0 ? ` (${followCount})` : ''}
              </Link>
            ))}
          </nav>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-sm text-gray-600 dark:text-gray-300" data-testid="herd-filter-help">
              {HERD_FEED_FILTER_DESCRIPTIONS[filter]}
            </p>
            {shuffles && onShuffle ? (
              <button
                type="button"
                onClick={onShuffle}
                data-testid="herd-shuffle"
                className="min-h-11 text-sm underline"
              >
                Shuffle
              </button>
            ) : null}
          </div>
        </>
      )}

      {directoryOnly && shuffles && onShuffle && (
        <button
          type="button"
          data-testid="herd-shuffle"
          className="min-h-11 px-2 text-sm underline"
          onClick={onShuffle}
        >
          Shuffle posts
        </button>
      )}
      {yourHerds.length > 0 || invitations.length > 0 ? (
        <div className="mt-4">
          <h2 className="text-sm font-medium">Your herds</h2>
          <ul className="herd-chips mt-2" data-testid="your-herds">
            {[...invitations, ...yourHerds].map((herd) => (
              <li key={herd.roomId}>
                <HerdChip herd={herd} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <form onSubmit={submit} className="mt-4" role="search">
        <label htmlFor={searchId} className="text-sm font-medium">
          Find herds
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id={searchId}
            type="search"
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search herd names"
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-gray-300 bg-transparent px-3 dark:border-gray-700"
          />
          <button className="min-h-11 rounded-xl bg-gray-900 px-4 text-sm text-white dark:bg-white dark:text-gray-900">
            Search
          </button>
        </div>
      </form>
      <div className="mt-2" aria-live="polite">
        {searchError ? (
          <p role="alert" className="text-sm">
            {searchError}
          </p>
        ) : searching ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">Finding herds…</p>
        ) : results.length > 0 ? (
          <ul className="herd-chips" data-testid="discover-groups">
            {shown.map((herd) => (
              <li key={herd.roomId}>
                <HerdChip herd={herd} testId="directory-group" />
              </li>
            ))}
            {shown.length < results.length ? (
              <li>
                <button
                  type="button"
                  onClick={() => setShowAll(true)}
                  className="min-h-11 px-2 text-sm underline"
                >
                  More herds
                </button>
              </li>
            ) : null}
          </ul>
        ) : (
          <p data-testid="discover-empty" className="text-sm text-gray-600 dark:text-gray-400">
            {allJoined
              ? searched
                ? 'You are already in every public herd that matches. Search for another name.'
                : 'You are already in every public herd. Create a new one.'
              : searched
                ? 'No public herds match. Try another name, or create one.'
                : 'No public herds yet. Create the first one.'}
          </p>
        )}
      </div>
    </section>
  )
}

function HerdChip({ herd, testId = 'herd-chip' }: { herd: HerdLink; testId?: string }) {
  return (
    <Link
      href={`/g/${encodeURIComponent(herd.roomId)}`}
      data-testid={testId}
      className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full border border-gray-300 px-3 text-sm dark:border-gray-700"
    >
      <span className="truncate">{herd.name}</span>
      {herd.note ? (
        <span className="shrink-0 text-xs text-gray-600 dark:text-gray-400">· {herd.note}</span>
      ) : null}
    </Link>
  )
}

/** Shared desktop subnav and compact mobile filter/browse controls. */
export function HerdsNavigation({
  filter,
  onSelect,
  onSearch,
  browse,
  onShuffle,
}: {
  filter: HerdFeedFilter
  onSelect: (filter: HerdFeedFilter) => void
  onSearch: (query: string) => void
  browse: ReactNode
  onShuffle: () => void
}) {
  const [query, setQuery] = useState('')
  const [browseOpen, setBrowseOpen] = useState(false)
  return (
    <div className="herds-navigation">
      <ViewTabs
        label="Herd feed filters"
        views={HERD_FEED_FILTERS}
        labels={HERD_FEED_FILTER_LABELS}
        current={filter}
        onSelect={onSelect}
        testId="herd-view-tabs"
      />
      <div className="herds-navigation-tools" data-swipe-ignore="">
        {(filter === 'random' || filter === 'followed-mix') && (
          <button
            type="button"
            className="herd-shuffle-action min-h-11 px-2 text-sm underline"
            onClick={onShuffle}
          >
            Shuffle
          </button>
        )}
        <form
          role="search"
          className="herds-nav-search"
          onSubmit={(event) => {
            event.preventDefault()
            onSearch(query.trim())
            setBrowseOpen(true)
          }}
        >
          <input
            aria-label="Search herd names"
            type="search"
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search herds"
            className="min-h-11 min-w-0 rounded-full border border-gray-400/40 bg-transparent px-3 text-base"
          />
          <button className="min-h-11 px-3 text-sm">Search</button>
        </form>
        <CreatePostDialog
          title="Herds"
          context="Find and manage your herds"
          label={
            <>
              <span className="herds-browse-label">Your herds</span>
              <svg
                className="herds-browse-icon"
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="5" />
                <path d="m12 12 5 5" />
              </svg>
            </>
          }
          triggerLabel="Find and manage herds"
          testId="herds-browse"
          triggerClassName="herds-browse-action"
          openRequested={browseOpen}
          onRequestClose={() => setBrowseOpen(false)}
        >
          {() => browse}
        </CreatePostDialog>
      </div>
    </div>
  )
}

/** Choose a joined herd, then let its page enforce membership and current rules. */
export function HerdPostPicker({ herds }: { herds: HerdLink[] }) {
  return (
    <CreatePostDialog
      title="Post to a herd"
      context="Choose where to share your post"
      label="Post"
      triggerLabel="Post to a herd"
      triggerClassName="profile-post-action"
      testId="herd-post"
    >
      {() =>
        herds.length ? (
          <ul className="space-y-2">
            {herds.map((herd) => (
              <li key={herd.roomId}>
                <Link
                  href={`/g/${encodeURIComponent(herd.roomId)}?compose=1`}
                  className="flex min-h-11 items-center rounded-xl border border-gray-400/40 px-4 py-2 [overflow-wrap:anywhere]"
                >
                  {herd.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="space-y-3">
            <p>Join a herd or create one before posting.</p>
            <Link href="/herds/new" className="inline-flex min-h-11 items-center underline">
              New herd
            </Link>
          </div>
        )
      }
    </CreatePostDialog>
  )
}
