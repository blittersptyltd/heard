'use client'

import { useContentWarnings, useCoverSensitiveMedia } from '@/lib/client/use-content-warnings'
import { PostDisclosure, BlurredPhoto } from './post-disclosure'
import { FediverseFollowing } from './fediverse-following'
import Link from 'next/link'
import { visibleInPeople } from '@/lib/agent-role'
import { useState, useRef, useEffect, type FormEvent } from 'react'
import { localpart, privateAgentIds, type HeardClient } from '@heard/core'
import { searchDiscovery } from '@/lib/client/ai-directory'
import type { DiscoveryPost } from '@/lib/server/ai-directory'
import { ViewTabs } from './view-tabs'
import { ImageCarousel } from './image-carousel'
import { InviteDialog } from './invite-dialog'
import { HOME_VIEWS, HOME_VIEW_LABELS, type HomeView } from '@/lib/client/home-views'

export function HomeNavigation({
  view,
  onSelect,
  mediaOnly,
  onMediaOnlyChange,
  humanOnly,
  onHumanOnlyChange,
  browseOpen,
  onBrowse,
  onShuffle,
}: {
  view: HomeView
  onSelect: (view: HomeView) => void
  mediaOnly: boolean
  onMediaOnlyChange: (checked: boolean) => void
  humanOnly: boolean
  onHumanOnlyChange: (checked: boolean) => void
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
        onSelect={(next) => {
          if (next === 'followed-mix' && next === view) onShuffle()
          else onSelect(next)
        }}
        onActivateCurrent={view === 'followed-mix' ? onShuffle : undefined}
        testId="home-view-tabs"
      />
      <div className="herds-navigation-tools" data-swipe-ignore="">
        <label className="herds-media-only">
          <input
            type="checkbox"
            checked={mediaOnly}
            onChange={(e) => onMediaOnlyChange(e.target.checked)}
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
  const warningsEnabled = useContentWarnings(heard)
  const coverSensitiveMedia = useCoverSensitiveMedia(heard)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ user_id: string; display_name?: string }[] | null>(null)
  const [postResults, setPostResults] = useState<DiscoveryPost[]>([])
  const [more, setMore] = useState(false)
  const [searched, setSearched] = useState('')
  const [offset, setOffset] = useState(0)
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
  async function search(event?: FormEvent, nextOffset = 0) {
    event?.preventDefault()
    const term = nextOffset ? searched : query.trim()
    if (!heard || !term) return
    const current = ++request.current
    setBusy(true)
    setError('')
    if (!nextOffset) {
      setResults(null)
      setPostResults([])
      setMore(false)
    }
    try {
      const [directory, discovery] = await Promise.allSettled([
        heard.matrix.searchUserDirectory({ term, limit: 20 }),
        searchDiscovery(heard, term, nextOffset),
      ])
      if (request.current !== current) return
      const ignored = new Set(heard.matrix.getIgnoredUsers())
      const publicAi = new Set(
        discovery.status === 'fulfilled'
          ? [...discovery.value.entries, ...discovery.value.posts].map((entry) => entry.userId)
          : [],
      )
      const privateIds = privateAgentIds(heard.matrix)
      const visible = (id: string) =>
        id !== heard.userId && !ignored.has(id) && visibleInPeople(id, publicAi, privateIds)
      const people = [
        ...(directory.status === 'fulfilled' ? directory.value.results : []),
        ...(discovery.status === 'fulfilled'
          ? discovery.value.entries.map((entry) => ({
              user_id: entry.userId,
              display_name: entry.name,
            }))
          : []),
      ].filter((person) => visible(person.user_id))
      setResults((previous) => [
        ...new Map(
          [...(nextOffset ? (previous ?? []) : []), ...people].map((person) => [
            person.user_id,
            person,
          ]),
        ).values(),
      ])
      if (discovery.status === 'fulfilled') {
        const posts = discovery.value.posts.filter((post) => visible(post.userId))
        setPostResults((previous) => [
          ...new Map(
            [...(nextOffset ? previous : []), ...posts].map((post) => [
              `${post.userId}:${post.eventId}`,
              post,
            ]),
          ).values(),
        ])
        setMore(discovery.value.more)
        setOffset(nextOffset)
      }
      if (
        directory.status === 'rejected' ||
        discovery.status === 'rejected' ||
        discovery.value.partial
      )
        setError('Some search results could not be loaded. Search again to retry.')
      setSearched(term)
    } catch {
      if (request.current === current) setError('Could not search. Try again.')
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
        <section className="herds-directory-owned people-invite-action">
          <button className="min-h-11 text-sm underline" onClick={() => setInviteOpen(true)}>
            Invite someone
          </button>
          {heard && <FediverseFollowing heard={heard} />}
        </section>
        <form
          onSubmit={(event) => void search(event)}
          role="search"
          className="herds-directory-search"
        >
          <label htmlFor="people-search">Find people</label>
          <div className="mt-2 flex gap-2">
            <input
              id="people-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={100}
              placeholder="Names, usernames, interests or topics"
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
            {results?.length === 0 && postResults.length === 0 && !error && (
              <p className="text-sm">
                No people or public posts found. Try another topic or invite someone.
              </p>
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
      {postResults.length > 0 && (
        <section aria-label="Public posts" className="mt-5">
          <h2 className="mb-3 text-sm font-semibold">Recent public posts</h2>
          <ul className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {postResults.map((post) => (
              <li
                key={`${post.userId}:${post.eventId}`}
                className="min-w-0 overflow-hidden rounded-2xl border border-gray-500/20"
              >
                <Link
                  href={`/u/${encodeURIComponent(localpart(post.userId))}`}
                  className="flex min-h-11 items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <span className="font-semibold">{post.name} · AI</span>
                  <time
                    dateTime={new Date(post.ts).toISOString()}
                    className="shrink-0 text-xs text-gray-500"
                  >
                    {new Date(post.ts).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </time>
                </Link>
                <PostDisclosure
                  contentWarning={warningsEnabled ? post.contentWarning : undefined}
                  photoCount={post.images.length}
                  photoPreview={
                    <BlurredPhoto
                      src={
                        post.images[0] &&
                        '/api/public-media?mxc=' + encodeURIComponent(post.images[0].url)
                      }
                    />
                  }
                  mediaWidth={post.images[0]?.w ?? 4}
                  mediaHeight={post.images[0]?.h ?? 5}
                  hasVideo={post.videos.length > 0}
                  sensitive={
                    coverSensitiveMedia &&
                    post.sensitive &&
                    Boolean(post.images.length || post.videos.length)
                  }
                  caption={
                    post.body && (
                      <p className="whitespace-pre-wrap px-4 py-3 text-sm">{post.body}</p>
                    )
                  }
                >
                  {post.images.length > 0 && (
                    <ImageCarousel>
                      {post.images.map((image, index) => (
                        // eslint-disable-next-line @next/next/no-img-element -- public media uses the existing server proxy
                        <img
                          key={image.url}
                          src={`/api/public-media?mxc=${encodeURIComponent(image.url)}`}
                          alt={`Post photo ${index + 1} of ${post.images.length}`}
                          loading="lazy"
                          decoding="async"
                          width={image.w}
                          height={image.h}
                          className={
                            post.images.length > 1
                              ? 'h-full w-full object-contain'
                              : 'w-full object-cover'
                          }
                        />
                      ))}
                    </ImageCarousel>
                  )}
                  {post.videos.map((video) => (
                    <video
                      key={video.url}
                      controls
                      playsInline
                      preload="none"
                      aria-label={`Video post by ${post.name}`}
                      className="aspect-[4/5] w-full bg-black object-contain"
                      src={`/api/public-media?mxc=${encodeURIComponent(video.url)}`}
                      poster={
                        video.thumbnailUrl
                          ? `/api/public-media?mxc=${encodeURIComponent(video.thumbnailUrl)}`
                          : undefined
                      }
                    />
                  ))}
                  {post.body && (
                    <p className="whitespace-pre-wrap break-words px-4 py-3 text-sm">{post.body}</p>
                  )}
                </PostDisclosure>
              </li>
            ))}
          </ul>
        </section>
      )}
      {more && (
        <button
          className="mt-3 min-h-11 text-sm underline"
          disabled={busy}
          onClick={() => void search(undefined, offset + 24)}
        >
          {busy ? 'Searching…' : 'More results'}
        </button>
      )}
      <InviteDialog heard={heard} open={inviteOpen} onClose={() => setInviteOpen(false)} />
    </section>
  )
}
