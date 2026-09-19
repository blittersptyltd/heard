'use client'

import Link from 'next/link'
import { localpart, type HeardClient, type HeardPost } from '@heard/core'
import { Avatar } from '@/components/person'

function when(ts: number): string {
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
      {posts.map((post) => {
        const room = heard.matrix.getRoom(post.roomId)
        const member = room?.getMember(post.author)
        const name = member?.name ?? post.author
        return (
          <li key={post.eventId} className="py-4">
            {showAuthor ? (
              <Link href={`/u/${localpart(post.author)}`} className="flex items-center gap-3">
                <Avatar
                  heard={heard}
                  mxc={member?.getMxcAvatarUrl() ?? null}
                  name={name}
                  size={36}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{name}</span>
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    {when(post.ts)}
                  </span>
                </span>
              </Link>
            ) : (
              <p className="text-xs text-gray-500 dark:text-gray-400">{when(post.ts)}</p>
            )}
            <p className="mt-2 text-base whitespace-pre-wrap">{post.body}</p>
          </li>
        )
      })}
    </ol>
  )
}
