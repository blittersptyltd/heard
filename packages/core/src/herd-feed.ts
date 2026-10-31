import {
  EventType,
  KnownMembership,
  RelationType,
  type MatrixClient,
  type Room,
} from 'matrix-js-sdk'
import { z } from 'zod'
import { comments } from './comments.js'
import { groups, isFavouriteGroup } from './groups.js'
import { heardGroupState } from './heard-rooms.js'
import { roomPosts, type HeardPost } from './posts.js'

/**
 * The /herds feed: posts from public herds (read by the server for everyone) plus the herds this
 * user is in (read and decrypted on this device). Each filter is a pure function of the posts and
 * their like and comment counts, so the client and a future server index rank the same way.
 */
export const HERD_FEED_FILTERS = [
  'all',
  'trending',
  'liked',
  'latest',
  'random',
  'followed',
  'followed-mix',
] as const
export type HerdFeedFilter = (typeof HERD_FEED_FILTERS)[number]

export const HERD_FEED_FILTER_LABELS: Record<HerdFeedFilter, string> = {
  all: 'All',
  trending: 'Trending',
  liked: 'Liked',
  latest: 'Latest',
  random: 'Random',
  followed: 'Followed',
  'followed-mix': 'Followed Mix',
}

export function isHerdFeedFilter(value: unknown): value is HerdFeedFilter {
  return typeof value === 'string' && (HERD_FEED_FILTERS as readonly string[]).includes(value)
}

/** Like and comment counts for one post; "recent" means the last 48 hours. */
export interface HerdPostStats {
  likes: number
  comments: number
  recentLikes: number
  recentComments: number
  lastActivity: number
}

export interface HerdFeedItem {
  post: HeardPost
  stats: HerdPostStats
}

const HOUR = 3_600_000
export const HERD_TRENDING_WINDOW_MS = 48 * HOUR
/** Random and Followed Mix draw from posts this recent, so a shuffle still feels current. */
export const HERD_RANDOM_WINDOW_MS = 14 * 24 * HOUR
/** Followed Mix samples from the most popular posts of followed herds. */
export const HERD_MIX_POOL = 60

/** Counts from the times of likes and comments. Future events (clock skew) count as now. */
export function herdPostStats(
  post: Pick<HeardPost, 'ts' | 'editedAt'>,
  likeTimes: number[],
  commentTimes: number[],
  now: number,
): HerdPostStats {
  const recent = (ts: number) => ts >= now - HERD_TRENDING_WINDOW_MS
  return {
    likes: likeTimes.length,
    comments: commentTimes.length,
    recentLikes: likeTimes.filter(recent).length,
    recentComments: commentTimes.filter(recent).length,
    lastActivity: [...likeTimes, ...commentTimes].reduce(
      (latest, ts) => Math.max(latest, Math.min(ts, now)),
      Math.max(post.ts, post.editedAt ?? 0),
    ),
  }
}

/** Comments count twice: they take more effort than a like. */
export function herdEngagement(stats: Pick<HerdPostStats, 'likes' | 'comments'>): number {
  return stats.likes + 2 * stats.comments
}

function ageHours(post: HeardPost, now: number): number {
  return Math.max(0, now - post.ts) / HOUR
}

/** All: total engagement with a gentle time decay, so good older posts still surface. */
export function herdBestScore(item: HerdFeedItem, now: number): number {
  return (1 + herdEngagement(item.stats)) / Math.pow(2 + ageHours(item.post, now), 0.8)
}

/** Trending: engagement from the last 48 hours with a steep decay (the existing Hot formula). */
export function herdTrendingScore(item: HerdFeedItem, now: number): number {
  const recent = item.stats.recentLikes + 2 * item.stats.recentComments
  return (1 + recent) / Math.pow(2 + ageHours(item.post, now), 1.5)
}

/** A stable 32-bit hash; the same seed and post always give the same position. */
function hash(text: string): number {
  let h = 2166136261
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619) >>> 0
  // One round of mixing spreads nearby seeds.
  h ^= h >>> 16
  h = Math.imul(h, 2246822507) >>> 0
  h ^= h >>> 13
  return h >>> 0
}

function unit(seed: string, key: string): number {
  return (hash(`${seed}:${key}`) + 1) / 4294967297
}

const key = (post: HeardPost) => `${post.roomId}:${post.eventId}`
const byNewest = (a: HerdFeedItem, b: HerdFeedItem) =>
  b.post.ts - a.post.ts || key(a.post).localeCompare(key(b.post))

function byScore(score: (item: HerdFeedItem) => number) {
  return (a: HerdFeedItem, b: HerdFeedItem) => score(b) - score(a) || byNewest(a, b)
}

export interface HerdRankOptions {
  now?: number
  /** Random and Followed Mix order; a new seed reshuffles. */
  seed?: string
  /** Room ids of followed herds. */
  followed?: ReadonlySet<string>
}

/** Orders (and for Followed, Random and Mix, narrows) the feed. Duplicates keep the first copy. */
export function rankHerdFeed(
  items: HerdFeedItem[],
  filter: HerdFeedFilter,
  options: HerdRankOptions = {},
): HeardPost[] {
  const now = options.now ?? Date.now()
  const seed = options.seed ?? ''
  const followed = options.followed ?? new Set<string>()
  const seen = new Set<string>()
  const unique = items.filter((item) => {
    const id = key(item.post)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  const recent = (item: HerdFeedItem) => item.post.ts >= now - HERD_RANDOM_WINDOW_MS
  let ordered: HerdFeedItem[]
  switch (filter) {
    case 'all':
      ordered = [...unique].sort(byScore((item) => herdBestScore(item, now)))
      break
    case 'trending':
      ordered = [...unique].sort(byScore((item) => herdTrendingScore(item, now)))
      break
    case 'liked':
      ordered = [...unique].sort(
        (a, b) =>
          b.stats.likes - a.stats.likes || b.stats.comments - a.stats.comments || byNewest(a, b),
      )
      break
    case 'latest':
      ordered = [...unique].sort(byNewest)
      break
    case 'random':
      ordered = unique
        .filter(recent)
        .sort((a, b) => unit(seed, key(a.post)) - unit(seed, key(b.post)) || byNewest(a, b))
      break
    case 'followed':
      ordered = unique.filter((item) => followed.has(item.post.roomId)).sort(byNewest)
      break
    case 'followed-mix': {
      const pool = unique
        .filter((item) => followed.has(item.post.roomId) && recent(item))
        .sort(byScore((item) => herdBestScore(item, now)))
        .slice(0, HERD_MIX_POOL)
      // Weighted random order (Efraimidis-Spirakis): popular posts tend to come first, not always.
      const weighted = (item: HerdFeedItem) =>
        Math.pow(unit(seed, key(item.post)), 1 / (1 + herdEngagement(item.stats)))
      ordered = pool.sort((a, b) => weighted(b) - weighted(a) || byNewest(a, b))
      break
    }
  }
  return ordered.map((item) => item.post)
}

/** Counts from this device's copy of a joined herd. Private content never leaves the device. */
export function localHerdFeedItems(room: Room, now = Date.now()): HerdFeedItem[] {
  return roomPosts(room).map((post) => {
    const likeTimes =
      room.relations
        .getChildEventsForEvent(post.eventId, RelationType.Annotation, EventType.Reaction)
        ?.getRelations()
        .filter((event) => !event.isRedacted())
        .map((event) => event.getTs()) ?? []
    const commentTimes = comments(room, post.eventId).map((comment) => comment.ts)
    return { post, stats: herdPostStats(post, likeTimes, commentTimes, now) }
  })
}

/** Every joined herd's posts, with counts. */
export function joinedHerdFeedItems(client: MatrixClient, now = Date.now()): HerdFeedItem[] {
  return groups(client).flatMap((room) => localHerdFeedItems(room, now))
}

/**
 * Adds public herd posts from the server. A herd this device has joined is read locally instead,
 * so its counts are live and its posts are never duplicated or shown stale.
 */
export function mergeHerdFeedItems(
  client: MatrixClient,
  local: HerdFeedItem[],
  remote: HerdFeedItem[],
): HerdFeedItem[] {
  const joined = new Set(
    client
      .getRooms()
      .filter((room) => room.getMyMembership() === KnownMembership.Join)
      .map((room) => room.roomId),
  )
  return [...local, ...remote.filter((item) => !joined.has(item.post.roomId))]
}

/* Follow */

/** Account data listing followed herds. Private to the user, synced to their devices. */
export const HERD_FOLLOWS_EVENT_TYPE = 'au.heard.herd_follows'
export const MAX_HERD_FOLLOWS = 1000
const roomIdSchema = z
  .string()
  .trim()
  .regex(/^![^:]+:.+$/)
const followsSchema = z.object({
  roomIds: z.array(z.string()).catch([]),
})

function parseFollows(content: unknown): string[] {
  return followsSchema
    .catch({ roomIds: [] })
    .parse(content ?? {})
    .roomIds.filter((id) => roomIdSchema.safeParse(id).success)
}

function storedFollows(client: MatrixClient): string[] {
  return parseFollows(client.getAccountData(HERD_FOLLOWS_EVENT_TYPE as never)?.getContent())
}

/**
 * Followed herds: the account data list, plus joined herds starred as favourites before Follow
 * existed (the Matrix m.favourite tag), so nothing anyone starred is lost.
 */
export function followedHerds(client: MatrixClient): Set<string> {
  return new Set([
    ...storedFollows(client),
    ...groups(client)
      .filter(isFavouriteGroup)
      .map((room) => room.roomId),
  ])
}

export function isFollowingHerd(client: MatrixClient, roomId: string): boolean {
  return followedHerds(client).has(roomId)
}

/**
 * Follow or unfollow a herd. Following needs no membership, so anyone can follow a public herd.
 * The favourite tag on a joined herd is kept in step for older clients.
 */
export async function setHerdFollow(
  client: MatrixClient,
  roomId: string,
  follow: boolean,
): Promise<void> {
  const id = roomIdSchema.parse(roomId)
  z.boolean().parse(follow)
  // Read the server copy so two quick follows on different devices or tabs do not lose one.
  const fresh = await client
    .getAccountDataFromServer(HERD_FOLLOWS_EVENT_TYPE as never)
    .then((content) => parseFollows(content))
    .catch(() => storedFollows(client))
  const current = fresh.filter((existing) => existing !== id)
  if (follow && current.length >= MAX_HERD_FOLLOWS)
    throw new Error(`You can follow up to ${MAX_HERD_FOLLOWS} herds. Unfollow one first.`)
  const next = follow ? [id, ...current] : current
  await client.setAccountData(HERD_FOLLOWS_EVENT_TYPE as never, { roomIds: next } as never)
  const room = client.getRoom(id)
  if (
    room &&
    room.getMyMembership() === KnownMembership.Join &&
    heardGroupState(room)?.kind === 'shared'
  ) {
    if (follow && !isFavouriteGroup(room)) await client.setRoomTag(id, 'm.favourite', {})
    if (!follow && isFavouriteGroup(room)) await client.deleteRoomTag(id, 'm.favourite')
  }
}
