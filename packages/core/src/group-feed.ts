import { EventType, RelationType, type MatrixClient, type Room } from 'matrix-js-sdk'
import { comments } from './comments.js'
import { groups, isFavouriteGroup } from './groups.js'
import { roomPosts, type HeardPost } from './posts.js'
import { heardGroupState } from './heard-rooms.js'
import type { Attachment } from './attachments.js'

/** A varied, stable photo from recent readable posts. Never disclose a former member's cache. */
export function groupCoverImage(client: MatrixClient, roomId: string): Attachment | null {
  const room = client.getRoom(roomId)
  if (!room) return null
  if (room.getMyMembership() !== 'join' || heardGroupState(room)?.kind !== 'shared') return null
  const candidates = roomPosts(room)
    .filter((post) => post.images.length > 0)
    .slice(0, 20)
    .flatMap((post) =>
      post.images
        .filter((image) => image.info.mimetype.startsWith('image/'))
        .map((image) => {
          const key = `${room.roomId}:${post.eventId}:${image.file?.url ?? image.url}`
          // Stable pseudo-random ordering keeps sync events and sort changes from flickering covers.
          let score = 2166136261
          for (const char of key) score = Math.imul(score ^ char.charCodeAt(0), 16777619) >>> 0
          return { image, key, score }
        }),
    )
  candidates.sort((a, b) => a.score - b.score || a.key.localeCompare(b.key))
  return candidates[0]?.image ?? null
}

export type GroupFeedSort = 'new' | 'active' | 'hot' | 'top'
export interface GroupPostRank {
  post: HeardPost
  engagement: number
  lastActivity: number
  hot: number
}

/** Score only locally readable posts and live relations. No private content goes to a server. */
export function groupPostRanks(room: Room, now = Date.now()): GroupPostRank[] {
  return roomPosts(room).map((post) => {
    const replies = comments(room, post.eventId)
    const reactionEvents =
      room.relations
        .getChildEventsForEvent(post.eventId, RelationType.Annotation, EventType.Reaction)
        ?.getRelations()
        .filter((event) => !event.isRedacted()) ?? []
    return rankGroupPost(
      post,
      replies.map((c) => c.ts),
      reactionEvents.map((e) => e.getTs()),
      now,
    )
  })
}

/** Comments carry twice the weight of reactions; Hot considers only the last 48 hours. */
export function rankGroupPost(
  post: HeardPost,
  commentTimes: number[],
  reactionTimes: number[],
  now: number,
): GroupPostRank {
  const recent = (ts: number) => ts >= now - 48 * 3_600_000 && ts <= now
  const recentEngagement =
    reactionTimes.filter(recent).length + commentTimes.filter(recent).length * 2
  return {
    post,
    engagement: reactionTimes.length + commentTimes.length * 2,
    lastActivity: [...commentTimes, ...reactionTimes].reduce(
      (latest, ts) => Math.max(latest, ts),
      Math.max(post.ts, post.editedAt ?? 0),
    ),
    hot: (1 + recentEngagement) / Math.pow(2 + Math.max(0, now - post.ts) / 3_600_000, 1.5),
  }
}

export function groupRankValue(rank: GroupPostRank, sort: GroupFeedSort): number {
  switch (sort) {
    case 'new':
      return rank.post.ts
    case 'active':
      return rank.lastActivity
    case 'hot':
      return rank.hot
    case 'top':
      return rank.engagement
  }
}

export function sortGroupPosts(ranks: GroupPostRank[], sort: GroupFeedSort): HeardPost[] {
  return [...ranks]
    .sort(
      (a, b) =>
        groupRankValue(b, sort) - groupRankValue(a, sort) ||
        b.post.ts - a.post.ts ||
        a.post.eventId.localeCompare(b.post.eventId),
    )
    .map((r) => r.post)
}

/** Every member's posts, restricted to joined shared groups even when stale tags remain. */
export function groupFeed(
  client: MatrixClient,
  favouritesOnly: boolean,
  sort: GroupFeedSort,
  now = Date.now(),
): HeardPost[] {
  return sortGroupPosts(
    groups(client)
      .filter((room) => !favouritesOnly || isFavouriteGroup(room))
      .flatMap((room) => groupPostRanks(room, now)),
    sort,
  )
}

/** Directory ranking for joined groups; discovery never pretends to know private engagement. */
export function sortedGroups(client: MatrixClient, sort: GroupFeedSort, now = Date.now()): Room[] {
  const ranked = groups(client).map((room) => {
    const ranks = groupPostRanks(room, now)
    const values = ranks.map((rank) => groupRankValue(rank, sort))
    const score =
      sort === 'hot' || sort === 'top'
        ? values.reduce((sum, n) => sum + n, 0)
        : Math.max(0, ...values)
    return { room, score }
  })
  return ranked
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.room.name.localeCompare(b.room.name) ||
        a.room.roomId.localeCompare(b.room.roomId),
    )
    .map(({ room }) => room)
}
