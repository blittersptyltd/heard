'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  QUICK_REACTIONS,
  feedRooms,
  loadOlder,
  comment,
  commentCount,
  comments,
  heardGroupState,
  localpart,
  reactions,
  toggleReaction,
  type HeardClient,
  type HeardPost,
  type PostVia,
} from '@heard/core'
import { Avatar } from '@/components/person'
import { PostImages } from '@/components/post-images'
import { reportWithPrompt } from '@/lib/client/reports-api'

export function when(ts: number): string {
  const diff = Date.now() - ts
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function PostList({
  heard,
  posts,
  showAuthor = true,
  roomIds,
}: {
  heard: HeardClient
  posts: HeardPost[]
  showAuthor?: boolean
  roomIds?: string[]
}) {
  const scope = JSON.stringify(
    (roomIds ?? feedRooms(heard.matrix).map((room) => room.roomId)).toSorted(),
  )
  return (
    <>
      {posts.length === 0 ? (
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Nothing here yet.</p>
      ) : (
        <ol data-testid="posts" className="post-grid mt-4">
          {posts.map((post) => (
            <PostItem key={post.eventId} heard={heard} post={post} showAuthor={showAuthor} />
          ))}
        </ol>
      )}
      <PostHistory key={scope} heard={heard} scope={scope} />
    </>
  )
}

/** One loader per room set. Errors pause automatic loading until an explicit retry. */
function PostHistory({ heard, scope }: { heard: HeardClient; scope: string }) {
  const sentinel = useRef<HTMLDivElement>(null)
  const loading = useRef(false)
  const initialized = useRef(new Set<string>())
  const [state, setState] = useState<'idle' | 'loading' | 'error' | 'done'>('idle')

  const next = useCallback(async () => {
    if (loading.current) return
    loading.current = true
    setState('loading')
    try {
      const ids: string[] = JSON.parse(scope)
      let more = false
      for (const id of ids) {
        const room = heard.matrix.getRoom(id)
        if (!room) continue
        if (initialized.current.has(id) && room.oldState.paginationToken === null) continue
        await loadOlder(heard.matrix, room, 30)
        initialized.current.add(id)
        if (room.oldState.paginationToken !== null) more = true
      }
      setState(more ? 'idle' : 'done')
    } catch {
      setState('error')
    } finally {
      loading.current = false
    }
  }, [heard, scope])

  useEffect(() => {
    if (state !== 'idle' || !sentinel.current) return
    // Fetch the first page even when navigation or existing cards put the sentinel offscreen.
    if (initialized.current.size === 0 && scope !== '[]') {
      void next()
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void next()
      },
      { rootMargin: '400px' },
    )
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [next, state, scope])

  return (
    <div ref={sentinel} data-testid="post-history" className="py-6 text-center text-sm">
      <p role="status">
        {state === 'loading'
          ? 'Loading older posts…'
          : state === 'done'
            ? 'You’re up to date.'
            : ''}
        {state === 'error' ? 'Could not load older posts.' : ''}
      </p>
      {state === 'idle' || state === 'error' ? (
        <button type="button" onClick={() => void next()} className="mt-2 underline">
          {state === 'error' ? 'Try again' : 'Load older'}
        </button>
      ) : null}
    </div>
  )
}

function viaName(via: PostVia): string {
  const name = via.displayName?.replace(/\s*\(agent\)\s*$/i, '').trim()
  return name || localpart(via.agentUserId)
}

function ViaChip({ via }: { via: PostVia }) {
  return (
    <span
      data-testid="via-agent"
      title={via.agentUserId}
      className="inline-flex shrink-0 items-center rounded-full bg-gray-100 px-1.5 py-0.5 text-xs font-normal text-gray-600 dark:bg-gray-800 dark:text-gray-300"
    >
      via {viaName(via)}
    </span>
  )
}

function PostItem({
  heard,
  post,
  showAuthor,
}: {
  heard: HeardClient
  post: HeardPost
  showAuthor: boolean
}) {
  const room = heard.matrix.getRoom(post.roomId)
  const member = room?.getMember(post.author)
  const name = member?.name ?? post.author
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const tallies = room ? reactions(room, post.eventId, heard.userId) : []
  const count = room ? commentCount(room, post.eventId) : 0
  const list = room && open ? comments(room, post.eventId) : []
  const group = room ? heardGroupState(room) : null
  const showPublic = group ? group.audience === 'everyone' : !post.wasEncrypted

  async function onReact(key: string): Promise<void> {
    setBusy(key)
    try {
      await toggleReaction(heard.matrix, post.roomId, post.eventId, key)
    } finally {
      setBusy(null)
    }
  }

  async function onComment(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!body) return
    setBusy('comment')
    try {
      await comment(heard.matrix, post.roomId, post.eventId, body)
      setText('')
    } finally {
      setBusy(null)
    }
  }

  return (
    <li
      className="min-w-0 rounded-2xl border border-gray-200 bg-white p-4 [overflow-wrap:anywhere] dark:border-gray-800 dark:bg-gray-950"
      data-testid="post"
      data-event-id={post.eventId}
    >
      {showAuthor ? (
        <Link href={`/u/${localpart(post.author)}`} className="flex items-center gap-3">
          <Avatar heard={heard} mxc={member?.getMxcAvatarUrl() ?? null} name={name} size={36} />
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{name}</span>
              {post.via ? <ViaChip via={post.via} /> : null}
            </span>
            <span className="block text-xs text-gray-500 dark:text-gray-400">{when(post.ts)}</span>
          </span>
        </Link>
      ) : (
        <p className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          {post.via ? <ViaChip via={post.via} /> : null}
          <span>
            {when(post.ts)}
            {showPublic ? <span data-testid="public-badge"> · Public</span> : null}
          </span>
        </p>
      )}
      {post.body ? <p className="mt-2 text-base whitespace-pre-wrap">{post.body}</p> : null}
      <PostImages heard={heard} images={post.images} />

      <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="reactions">
        {QUICK_REACTIONS.map((key) => {
          const tally = tallies.find((t) => t.key === key)
          return (
            <button
              key={key}
              type="button"
              aria-label={`React ${key}`}
              aria-pressed={tally?.mine ?? false}
              disabled={busy === key}
              onClick={() => onReact(key)}
              className={`h-9 rounded-full border px-3 text-sm ${
                tally?.mine
                  ? 'border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-gray-900'
                  : 'border-gray-300 dark:border-gray-700'
              }`}
            >
              {key}
              {tally ? <span className="ml-1">{tally.count}</span> : null}
            </button>
          )
        })}
        {post.author !== heard.userId ? (
          <button
            type="button"
            data-testid="report-post"
            onClick={() =>
              reportWithPrompt(heard, {
                roomId: post.roomId,
                eventId: post.eventId,
                reportedUserId: post.author,
              }).catch(() => undefined)
            }
            className="ml-auto h-9 text-xs text-gray-500 underline dark:text-gray-400"
          >
            Report
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          data-testid="comments-toggle"
          className={`h-9 text-sm underline ${post.author !== heard.userId ? '' : 'ml-auto'}`}
        >
          {count === 1 ? '1 comment' : `${count} comments`}
        </button>
      </div>

      {open ? (
        <div className="mt-3 space-y-3" data-testid="comments">
          {list.map((c) => (
            <div key={c.eventId} className="flex items-start gap-2 text-sm">
              <span className="font-medium">{room?.getMember(c.sender)?.name ?? c.sender}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{c.body}</span>
            </div>
          ))}
          <form onSubmit={onComment} className="flex gap-2">
            <input
              aria-label="Add a comment"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Add a comment"
              autoComplete="off"
              className="h-10 min-w-0 flex-1 rounded-full border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900"
            />
            <button
              type="submit"
              disabled={busy === 'comment' || !text.trim()}
              className="h-10 rounded-full bg-gray-900 px-4 text-sm text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
            >
              Reply
            </button>
          </form>
        </div>
      ) : null}
    </li>
  )
}
