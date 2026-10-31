import {
  EventType,
  KnownMembership,
  RelationType,
  type MatrixClient,
  type Room,
} from 'matrix-js-sdk'
import { z } from 'zod'
import { comments } from './comments.js'
import { groups } from './groups.js'
import { roomPosts, type HeardPost } from './posts.js'

/**
 * The /herds feed: posts from public herds (read by the server for everyone) plus the herds this
 * user is in (read and decrypted on this device). Each filter is a pure function of the posts and
 * who liked and commented when, so the client and a future server index rank the same way.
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

/** One like (any reaction) or comment: who and when. */
export interface HerdInteraction {
  userId: string
  ts: number
}

export interface HerdFeedItem {
  post: HeardPost
  /** One entry per person who reacted (their latest reaction). */
  likes: HerdInteraction[]
  comments: HerdInteraction[]
}

/** Counts for one post as seen by one viewer. */
export interface HerdPostStats {
  /** Everyone's likes and comments (All uses these). */
  likes: number
  comments: number
  /** Likes and comments by other people: not the viewer and not the post's author. */
  otherLikes: number
  otherComments: number
  /** When the viewer liked it, if they did. */
  likedByMeAt: number | null
}

const HOUR = 3_600_000
export const HERD_TRENDING_WINDOW_MS = 48 * HOUR
/** Trending widens to a week when fewer than this many posts had engagement in 48 hours. */
export const HERD_TRENDING_FALLBACK_MS = 7 * 24 * HOUR
export const HERD_TRENDING_MIN_POSTS = 5
/** Random and Followed Mix draw from posts this recent, so a shuffle still feels current. */
export const HERD_RANDOM_WINDOW_MS = 14 * 24 * HOUR
/** Followed Mix samples from the most popular posts of followed herds. */
export const HERD_MIX_POOL = 60

/** Collapse to one like per person (their latest), ignoring future-dated events (clock skew). */
export function uniqueInteractions(events: HerdInteraction[], now: number): HerdInteraction[] {
  const latest = new Map<string, number>()
  for (const event of events) {
    const ts = Math.min(event.ts, now)
    latest.set(event.userId, Math.max(latest.get(event.userId) ?? 0, ts))
  }
  return [...latest].map(([userId, ts]) => ({ userId, ts }))
}

function others(item: HerdFeedItem, viewer: string | null, events: HerdInteraction[]) {
  return events.filter((e) => e.userId !== viewer && e.userId !== item.post.author)
}

export function herdPostStats(
  item: HerdFeedItem,
  viewer: string | null,
  now: number,
): HerdPostStats {
  const mine = item.likes.filter((like) => like.userId === viewer)
  return {
    likes: item.likes.length,
    comments: item.comments.length,
    otherLikes: others(item, viewer, item.likes).length,
    otherComments: others(item, viewer, item.comments).length,
    likedByMeAt: mine.length ? Math.min(now, Math.max(...mine.map((like) => like.ts))) : null,
  }
}

/** Other people's engagement since a time; comments count twice, they take more effort. */
export function otherEngagementSince(
  item: HerdFeedItem,
  viewer: string | null,
  since: number,
): number {
  const recent = (e: HerdInteraction) => e.ts >= since
  return (
    others(item, viewer, item.likes).filter(recent).length +
    2 * others(item, viewer, item.comments).filter(recent).length
  )
}

function ageHours(post: HeardPost, now: number): number {
  return Math.max(0, now - post.ts) / HOUR
}

/** All: everyone's engagement with a gentle time decay, so good older posts still surface. */
export function herdBestScore(item: HerdFeedItem, now: number): number {
  return (
    (1 + item.likes.length + 2 * item.comments.length) / Math.pow(2 + ageHours(item.post, now), 0.8)
  )
}

/** Popular for Followed Mix: other people's engagement with the same gentle decay as All. */
export function herdPopularScore(item: HerdFeedItem, viewer: string | null, now: number): number {
  return (1 + otherEngagementSince(item, viewer, 0)) / Math.pow(2 + ageHours(item.post, now), 0.8)
}

/**
 * The Trending window: 48 hours, widened to 7 days when fewer than HERD_TRENDING_MIN_POSTS posts
 * had any engagement from other people in the last 48 hours.
 */
export function herdTrendingWindow(
  items: HerdFeedItem[],
  viewer: string | null,
  now: number,
): number {
  const active = items.filter(
    (item) => otherEngagementSince(item, viewer, now - HERD_TRENDING_WINDOW_MS) > 0,
  ).length
  return active >= HERD_TRENDING_MIN_POSTS ? HERD_TRENDING_WINDOW_MS : HERD_TRENDING_FALLBACK_MS
}

/** A stable 32-bit hash; the same seed and post always give the same position. */
function hash(text: string): number {
  let h = 2166136261
  for (const char of text) h = Math.imul(h ^ char.charCodeAt(0), 16777619) >>> 0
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
  /** Room ids of followed herds (explicit follows plus herds the viewer is in). */
  followed?: ReadonlySet<string>
  /** The viewer, for Liked and for leaving their own activity out of Trending. */
  viewer?: string | null
}

/** Orders (and for most filters, narrows) the feed. Duplicates keep the first copy. */
export function rankHerdFeed(
  items: HerdFeedItem[],
  filter: HerdFeedFilter,
  options: HerdRankOptions = {},
): HeardPost[] {
  const now = options.now ?? Date.now()
  const seed = options.seed ?? ''
  const followed = options.followed ?? new Set<string>()
  const viewer = options.viewer ?? null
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
    case 'trending': {
      // Posts other people liked and commented on lately; the viewer's and author's own activity
      // does not count. Hot decay keeps it moving.
      const since = now - herdTrendingWindow(unique, viewer, now)
      const score = (item: HerdFeedItem) =>
        otherEngagementSince(item, viewer, since) / Math.pow(2 + ageHours(item.post, now), 1.5)
      ordered = unique
        .filter((item) => otherEngagementSince(item, viewer, since) > 0)
        .sort(byScore(score))
      break
    }
    case 'liked': {
      // Posts the viewer liked, most recently liked first.
      const likedAt = (item: HerdFeedItem) => herdPostStats(item, viewer, now).likedByMeAt
      ordered = unique
        .filter((item) => likedAt(item) !== null)
        .sort((a, b) => likedAt(b)! - likedAt(a)! || byNewest(a, b))
      break
    }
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
        .sort(byScore((item) => herdPopularScore(item, viewer, now)))
        .slice(0, HERD_MIX_POOL)
      // Weighted random order (Efraimidis-Spirakis): popular posts tend to come first, not always.
      const weighted = (item: HerdFeedItem) =>
        Math.pow(unit(seed, key(item.post)), 1 / (1 + otherEngagementSince(item, viewer, 0)))
      ordered = pool.sort((a, b) => weighted(b) - weighted(a) || byNewest(a, b))
      break
    }
  }
  return ordered.map((item) => item.post)
}

/** Likes and comments from this device's copy of a joined herd. Private content stays here. */
export function localHerdFeedItems(room: Room, now = Date.now()): HerdFeedItem[] {
  return roomPosts(room).map((post) => {
    const likes =
      room.relations
        .getChildEventsForEvent(post.eventId, RelationType.Annotation, EventType.Reaction)
        ?.getRelations()
        .filter((event) => !event.isRedacted() && event.getSender())
        .map((event) => ({ userId: event.getSender()!, ts: event.getTs() })) ?? []
    return {
      post,
      likes: uniqueInteractions(likes, now),
      comments: comments(room, post.eventId).map((c) => ({ userId: c.sender, ts: c.ts })),
    }
  })
}

/** Every joined herd's posts, with likes and comments. */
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

/**
 * Account data for Follow. Private to the user, synced to their devices.
 *
 * - `roomIds`: herds followed without membership (the light, no-join interest signal).
 * - `unfollowed`: herds you are in but muted from Followed (Unfollow on a joined herd).
 *
 * Joining a herd follows it by default: followed = roomIds ∪ (joined herds − unfollowed). Nothing
 * is written on join, so existing memberships need no migration. Leaving a herd drops the
 * membership follow (unless it is also in roomIds) and clears its unfollowed entry, so rejoining
 * follows again by default.
 */
export const HERD_FOLLOWS_EVENT_TYPE = 'au.heard.herd_follows'
export const MAX_HERD_FOLLOWS = 1000
const roomIdSchema = z
  .string()
  .trim()
  .regex(/^![^:]+:.+$/)
const roomIdList = z
  .array(z.string())
  .catch([])
  .transform((ids) => ids.filter((id) => roomIdSchema.safeParse(id).success))
const followsSchema = z
  .object({ roomIds: roomIdList, unfollowed: roomIdList })
  .catch({ roomIds: [], unfollowed: [] })

export interface HerdFollows {
  roomIds: string[]
  unfollowed: string[]
}

function parseFollows(content: unknown): HerdFollows {
  const parsed = followsSchema.parse(content ?? {})
  return { roomIds: parsed.roomIds ?? [], unfollowed: parsed.unfollowed ?? [] }
}

function localFollows(client: MatrixClient): HerdFollows {
  return parseFollows(client.getAccountData(HERD_FOLLOWS_EVENT_TYPE as never)?.getContent())
}

/** Herds followed without membership. */
export function explicitHerdFollows(client: MatrixClient): Set<string> {
  return new Set(localFollows(client).roomIds)
}

/** Joined herds the user has unfollowed (muted from Followed without leaving). */
export function unfollowedHerds(client: MatrixClient): Set<string> {
  return new Set(localFollows(client).unfollowed)
}

/** Followed herds for the Followed filters: explicit follows plus joined herds not unfollowed. */
export function followedHerds(client: MatrixClient): Set<string> {
  const { roomIds, unfollowed } = localFollows(client)
  const muted = new Set(unfollowed)
  return new Set([
    ...roomIds,
    ...groups(client)
      .map((room) => room.roomId)
      .filter((id) => !muted.has(id)),
  ])
}

export function isFollowingHerd(client: MatrixClient, roomId: string): boolean {
  return followedHerds(client).has(roomId)
}

async function updateFollows(
  client: MatrixClient,
  change: (follows: HerdFollows) => HerdFollows,
): Promise<void> {
  // Read the server copy so two quick changes on different devices or tabs do not lose one.
  const fresh = await client
    .getAccountDataFromServer(HERD_FOLLOWS_EVENT_TYPE as never)
    .then((content) => parseFollows(content))
    .catch(() => localFollows(client))
  const next = change(fresh)
  if (next.roomIds.length > MAX_HERD_FOLLOWS)
    throw new Error(`You can follow up to ${MAX_HERD_FOLLOWS} herds. Unfollow one first.`)
  next.unfollowed = next.unfollowed.slice(0, MAX_HERD_FOLLOWS)
  await client.setAccountData(HERD_FOLLOWS_EVENT_TYPE as never, next as never)
}

function isJoinedHerd(client: MatrixClient, roomId: string): boolean {
  return groups(client).some((room) => room.roomId === roomId)
}

/**
 * Follow or unfollow a herd. On a herd you are in, Unfollow mutes it from Followed and Followed
 * Mix without leaving, and Follow undoes that. On a herd you are not in, Follow needs no
 * membership.
 */
export async function setHerdFollow(
  client: MatrixClient,
  roomId: string,
  follow: boolean,
): Promise<void> {
  const id = roomIdSchema.parse(roomId)
  z.boolean().parse(follow)
  const joined = isJoinedHerd(client, id)
  await updateFollows(client, ({ roomIds, unfollowed }) => {
    const others = roomIds.filter((existing) => existing !== id)
    const unmuted = unfollowed.filter((existing) => existing !== id)
    if (follow) return { roomIds: joined ? roomIds : [id, ...others], unfollowed: unmuted }
    return { roomIds: others, unfollowed: joined ? [id, ...unmuted] : unmuted }
  })
}

/**
 * Forgets an unfollow of a herd (after leaving or joining), so membership follows by default
 * again. Writes only when there is something to clear.
 */
export async function clearHerdUnfollow(client: MatrixClient, roomId: string): Promise<void> {
  if (!unfollowedHerds(client).has(roomId)) return
  await updateFollows(client, ({ roomIds, unfollowed }) => ({
    roomIds,
    unfollowed: unfollowed.filter((existing) => existing !== roomId),
  }))
}

/** Drops a herd from both follow lists (after it was deleted). Writes only when listed. */
export async function forgetHerdFollow(client: MatrixClient, roomId: string): Promise<void> {
  const { roomIds, unfollowed } = localFollows(client)
  if (!roomIds.includes(roomId) && !unfollowed.includes(roomId)) return
  await updateFollows(client, (follows) => ({
    roomIds: follows.roomIds.filter((id) => id !== roomId),
    unfollowed: follows.unfollowed.filter((id) => id !== roomId),
  }))
}
