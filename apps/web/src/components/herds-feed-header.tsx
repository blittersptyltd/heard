'use client'

import Link from 'next/link'
import { useId, useState, type FormEvent } from 'react'
import type { PageOption } from './page-options-menu'
import { ViewTabs } from './view-tabs'
import { CreatePostDialog } from './create-post-dialog'
import { PostComposer } from './post-composer'
import type { HeardClient } from '@heard/core'
import { HERD_VIEWS, HERD_VIEW_LABELS, type HerdView } from '@/lib/client/herd-views'

export const HERD_FEED_FILTER_DESCRIPTIONS: Record<HerdView, string> = {
  trending: 'Posts other people are liking and commenting on in the last 48 hours.',
  saved: 'Community posts you saved, most recently saved first.',
  liked: 'Posts you liked, most recently liked first.',
  latest: 'Newest posts first.',
  random: 'A shuffle of posts from the last two weeks. Find something new.',
  followed:
    'Newest posts from communities you follow. Communities you join are followed until you unfollow.',
  'followed-mix': 'A random mix of popular posts from communities you follow.',
}

const BROWSE_LIMIT = 8

export interface HerdLink {
  roomId: string
  name: string
  /** Shown after the name, such as "Invitation" or "Request sent". */
  tags?: string[]
  note?: string
}

/**
 * The top card of the communities feed: filters, New community, and a simple way to find communities by name or tag.
 * Your communities and invitations are quick links; each community's card is the top of its own page.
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
  newHerdHref = '/herds?create=1',
}: {
  filter: HerdView
  followCount: number
  yourHerds: HerdLink[]
  invitations: HerdLink[]
  /** Listed communities you are not in yet that match the search (or a first page to explore). */
  results: HerdLink[]
  searched: string
  /** Matches exist, but you are in all of them. */
  allJoined?: boolean
  searching: boolean
  searchError?: string
  onSearch: (query: string) => void
  onShuffle?: () => void
  /** Inside the phone Communities panel, which has its own title: no heading or intro. */
  compact?: boolean
  /** A filter was tapped (the phone Communities panel closes on the chosen feed). */
  onPick?: () => void
  /** Directory dialog: feed filters live in the subnav. */
  directoryOnly?: boolean
  newHerdHref?: string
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
      className={
        directoryOnly
          ? 'herds-directory-grid'
          : compact
            ? 'herds-header-compact'
            : 'home-controls herds-header'
      }
      aria-label="Communities"
      data-testid="herds-header"
    >
      {!directoryOnly && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          {compact ? null : (
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold">Communities</h1>
              <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                See posts from public communities and communities you’ve joined.
              </p>
            </div>
          )}
          <Link
            href={newHerdHref}
            scroll={false}
            data-testid="new-group"
            className="inline-flex min-h-11 items-center rounded-full border px-5 text-sm font-medium"
          >
            New community
          </Link>
        </div>
      )}

      {!directoryOnly && (
        <>
          <nav
            aria-label="Filter community posts"
            className="herd-filters mt-4"
            data-testid="herd-filters"
            data-swipe-ignore=""
          >
            {HERD_VIEWS.map((value) => (
              <Link
                key={value}
                href={value === 'latest' ? '/herds' : `/herds?filter=${value}`}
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
                {HERD_VIEW_LABELS[value]}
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

      <form
        onSubmit={submit}
        className={directoryOnly ? 'herds-directory-search' : 'mt-4'}
        role="search"
      >
        <label htmlFor={searchId} className="text-sm font-medium">
          Find communities
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id={searchId}
            type="search"
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Name or tag"
            className="min-h-11 min-w-0 flex-1 rounded-full border border-gray-300 bg-transparent px-3 dark:border-gray-700"
          />
          <button className="heard-glass-action min-h-11 shrink-0 px-4 text-sm">Search</button>
        </div>
      </form>
      <div className={directoryOnly ? 'herds-directory-results' : 'mt-2'} aria-live="polite">
        {searchError ? (
          <p role="alert" className="text-sm">
            {searchError}
          </p>
        ) : searching ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">Finding communities…</p>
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
                  More communities
                </button>
              </li>
            ) : null}
          </ul>
        ) : (
          <p data-testid="discover-empty" className="text-sm text-gray-600 dark:text-gray-400">
            {allJoined
              ? searched
                ? 'You are already in every public community that matches. Search for another name or tag.'
                : 'You are already in every public community. Create a new one.'
              : searched
                ? 'No public communities match. Try another name or tag, or create one.'
                : 'No public communities yet. Create the first one.'}
          </p>
        )}
      </div>
      {directoryOnly || yourHerds.length > 0 || invitations.length > 0 ? (
        <div className={directoryOnly ? 'herds-directory-owned' : 'mt-4'}>
          <div className="flex min-h-11 items-center justify-between gap-3">
            <h2 className="text-sm font-medium">Your communities</h2>
          </div>
          {directoryOnly && yourHerds.length === 0 && invitations.length === 0 && (
            <p className="text-sm text-gray-500">Communities you join will appear here.</p>
          )}
          <ul className="herd-chips mt-2" data-testid="your-herds">
            {[...invitations, ...yourHerds].map((herd) => (
              <li key={herd.roomId}>
                <HerdChip herd={herd} />
              </li>
            ))}
            {directoryOnly && (
              <li>
                <Link
                  href={newHerdHref}
                  scroll={false}
                  data-testid="new-group"
                  className="heard-glass-action inline-flex min-h-11 items-center gap-1 px-3 text-sm"
                >
                  <span aria-hidden="true">+</span> Add community
                </Link>
              </li>
            )}
          </ul>
        </div>
      ) : null}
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
      <span className="min-w-0">
        <span className="block truncate">{herd.name}</span>
        {!!herd.tags?.length && (
          <span className="block text-xs text-gray-500 [overflow-wrap:anywhere]">
            {herd.tags.join(' · ')}
          </span>
        )}
      </span>
      {herd.note ? (
        <span className="shrink-0 text-xs text-gray-600 dark:text-gray-400">· {herd.note}</span>
      ) : null}
    </Link>
  )
}

/** Feed controls stay in the header; discovery expands in the page below it. */
export function HerdsNavigation({
  filter,
  onSelect,
  browseOpen,
  mediaOnly,
  onMediaOnlyChange,
  humanOnly,
  onHumanOnlyChange,
  hideAutomated = false,
  onHideAutomatedChange,
  onBrowse,
  onShuffle,
}: {
  filter: HerdView
  onSelect: (filter: HerdView) => void
  browseOpen: boolean
  mediaOnly: boolean
  onMediaOnlyChange: (checked: boolean) => void
  humanOnly: boolean
  onHumanOnlyChange: (checked: boolean) => void
  hideAutomated?: boolean
  onHideAutomatedChange?: (checked: boolean) => void
  onBrowse: () => void
  onShuffle: () => void
}) {
  return (
    <div className="herds-navigation">
      <ViewTabs
        label="Community feed filters"
        views={HERD_VIEWS}
        labels={HERD_VIEW_LABELS}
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
        <label className="herds-media-only">
          <input
            type="checkbox"
            checked={mediaOnly}
            onChange={(event) => onMediaOnlyChange(event.target.checked)}
          />
          Media only
        </label>
        <label className="herds-media-only">
          <input
            type="checkbox"
            checked={humanOnly}
            onChange={(event) => onHumanOnlyChange(event.target.checked)}
          />
          Human only
        </label>
        {onHideAutomatedChange && (
          <label className="herds-media-only">
            <input
              type="checkbox"
              checked={hideAutomated}
              onChange={(event) => onHideAutomatedChange(event.target.checked)}
            />
            Hide automated accounts
          </label>
        )}
        <button
          type="button"
          className="herds-browse-action"
          data-testid="herds-browse"
          aria-label="Find communities"
          aria-expanded={browseOpen}
          aria-controls="herds-directory"
          onClick={onBrowse}
        >
          <span className="herds-browse-chip heard-glass-action">
            <span className="herds-browse-label">Find communities</span>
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
          </span>
        </button>
      </div>
    </div>
  )
}

/** Use the normal composer, with one destination selector rather than a preliminary dialog. */
export function HerdPostComposer({
  herds,
  heard,
  newHerdHref = '/herds?create=1',
}: {
  herds: HerdLink[]
  newHerdHref?: string
  heard: HeardClient | null
}) {
  return (
    <CreatePostDialog
      context="Share with a community"
      label={
        <span aria-hidden="true" className="text-2xl leading-none">
          +
        </span>
      }
      triggerLabel="New community post"
      triggerClassName="profile-post-action"
      testId="herd-post"
    >
      {(close) =>
        herds.length && heard ? (
          <PostComposer
            heard={heard}
            audiences={herds.map((herd) => ({
              roomId: herd.roomId,
              label: herd.name,
            }))}
            audienceLabel="Post to community"
            onPosted={close}
          />
        ) : (
          <div className="space-y-3">
            <p>
              {heard
                ? 'Join a community or create one before posting.'
                : 'Loading your communities…'}
            </p>
            <Link
              href={newHerdHref}
              scroll={false}
              onClick={close}
              className="inline-flex min-h-11 items-center underline"
            >
              New community
            </Link>
          </div>
        )
      }
    </CreatePostDialog>
  )
}

/** Same page actions and state as desktop controls, exposed by the mobile header. */
export function herdPageOptions({
  filter,
  mediaOnly,
  onMediaOnlyChange,
  humanOnly,
  onHumanOnlyChange,
  hideAutomated = false,
  onHideAutomatedChange,
  onBrowse,
  onShuffle,
}: {
  filter: HerdView
  mediaOnly: boolean
  onMediaOnlyChange: (checked: boolean) => void
  humanOnly: boolean
  onHumanOnlyChange: (checked: boolean) => void
  hideAutomated?: boolean
  onHideAutomatedChange?: (checked: boolean) => void
  onBrowse: () => void
  onShuffle: () => void
}): PageOption[] {
  return [
    {
      id: 'media-only',
      label: 'Media only',
      checked: mediaOnly,
      icon: (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <circle cx="8" cy="8" r="1.5" />
          <path d="m3 17 6-6 4 4 3-3 5 5" />
        </svg>
      ),
      onSelect: () => onMediaOnlyChange(!mediaOnly),
    },
    {
      id: 'human-only',
      label: 'Human only',
      icon: (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21v-2a8 8 0 0 1 16 0v2" strokeLinecap="round" />
        </svg>
      ),
      checked: humanOnly,
      onSelect: () => onHumanOnlyChange(!humanOnly),
    },
    ...(onHideAutomatedChange
      ? [
          {
            id: 'hide-automated',
            label: 'Hide automated accounts',
            checked: hideAutomated,
            onSelect: () => onHideAutomatedChange(!hideAutomated),
          },
        ]
      : []),
    {
      id: 'find-herds',
      label: 'Find communities',
      icon: (
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
      ),
      onSelect: onBrowse,
    },
    ...(filter === 'random' || filter === 'followed-mix'
      ? [
          {
            id: 'shuffle',
            label: 'Shuffle',
            icon: (
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="m17 3 4 4-4 4M3 7h4l10 10h4M3 17h4L17 7h4m-4 6 4 4-4 4" />
              </svg>
            ),
            onSelect: onShuffle,
          },
        ]
      : []),
  ]
}
