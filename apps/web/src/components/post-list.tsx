'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import {
  QUICK_REACTIONS,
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
import { AttachmentImage } from '@/components/attachment-image'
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
}: {
  heard: HeardClient
  posts: HeardPost[]
  showAuthor?: boolean
}) {
  if (posts.length === 0)
    return <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Nothing here yet.</p>
  return (
    <ol data-testid="posts" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
      {posts.map((post) => (
        <PostItem key={post.eventId} heard={heard} post={post} showAuthor={showAuthor} />
      ))}
    </ol>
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
    <li className="py-4" data-testid="post" data-event-id={post.eventId}>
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
      {post.images.length ? (
        <div
          className={`mt-3 grid gap-2 ${post.images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}
          data-testid="post-images"
        >
          {post.images.map((image, i) => (
            <AttachmentImage
              key={image.file?.url ?? image.url ?? i}
              heard={heard}
              attachment={image}
            />
          ))}
        </div>
      ) : null}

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
              className="h-10 flex-1 rounded-full border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900"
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
