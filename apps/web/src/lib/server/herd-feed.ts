import 'server-only'
import { resolvePublicPosts, type PublicEvent, type PublicPost } from './public-profile'

/**
 * Public herd posts for the herds feed and for people who have not joined a public herd.
 *
 * Only listed herds whose history is world_readable and that have no encryption are read, through
 * the service account (an ordinary account, so Matrix itself refuses anything else). Encrypted and
 * private herds never pass through the server: members read and decrypt them on their device.
 *
 * Reading is bounded (MAX_HERDS herds, MAX_EVENTS recent events each) and cached for CACHE_MS, so
 * the cost does not grow with the number of viewers. For thousands of active herds this should
 * move to an index table filled from the homeserver (see BLI-1747).
 */
export const MAX_HERDS = 300
export const MAX_EVENTS = 300
export const MAX_POSTS_PER_HERD = 40
export const MAX_FEED_POSTS = 600
export const CACHE_MS = 30_000
const CONCURRENCY = 8

export interface PublicHerd {
  roomId: string
  name: string
}

export interface PublicHerdPost extends PublicPost {
  roomId: string
  herdName: string
  author: string
  authorName?: string
  authorAvatarUrl?: string | null
  question?: boolean
  /**
   * Who liked (one entry per person, their latest reaction) and who commented, with times. The
   * browser ranks per viewer (Liked, and Trending without the viewer's or author's own activity).
   * These are reaction and thread events any signed-in reader of a world_readable herd can see.
   */
  likes: Interaction[]
  comments: Interaction[]
}

export interface Interaction {
  userId: string
  ts: number
}

export interface HerdFeedDeps {
  listedHerds(limit: number): Promise<PublicHerd[]>
  get(path: string): Promise<Response>
  now(): number
}

const room = (roomId: string) => `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}`

async function json<T>(response: Response): Promise<T | null> {
  if (!response.ok) return null
  return (await response.json().catch(() => null)) as T | null
}

/** True only for an unencrypted, world readable, not deleted herd (not a chat or profile). */
export async function isPublicHerd(deps: HerdFeedDeps, roomId: string): Promise<boolean> {
  const [encryption, history, group, create] = await Promise.all([
    deps.get(`${room(roomId)}/state/m.room.encryption/`),
    deps.get(`${room(roomId)}/state/m.room.history_visibility/`),
    deps.get(`${room(roomId)}/state/au.heard.group/`),
    deps.get(`${room(roomId)}/state/m.room.create/`),
  ])
  // Fail closed: only a clear "no encryption state" counts as unencrypted.
  if (encryption.status !== 404) return false
  const visibility = await json<{ history_visibility?: string }>(history)
  const kind = await json<{ kind?: string; archived?: unknown }>(group)
  const created = await json<Record<string, unknown>>(create)
  return (
    visibility?.history_visibility === 'world_readable' &&
    kind?.kind === 'shared' &&
    // A deleted (archived) herd never shows, even if its directory row were still listed.
    kind.archived !== true &&
    created !== null &&
    created['au.heard.chat'] !== true
  )
}

interface Relation {
  rel_type?: unknown
  event_id?: unknown
}

/** Posts with like and comment counts from one herd's recent events. Redacted events drop out. */
export function herdPostsFromEvents(
  herd: PublicHerd,
  events: PublicEvent[],
  members: Record<string, { display_name?: string | null; avatar_url?: string | null }>,
  now: number,
): PublicHerdPost[] {
  const likes = new Map<string, Map<string, number>>()
  const replies = new Map<string, Interaction[]>()
  for (const event of events) {
    const relation = event.content['m.relates_to'] as Relation | undefined
    if (typeof relation?.event_id !== 'string') continue
    if (event.type === 'm.reaction' && relation.rel_type === 'm.annotation') {
      // One like per person per post, whichever reaction they chose.
      const byUser = likes.get(relation.event_id) ?? new Map<string, number>()
      // Future-dated events (clock skew) count as now.
      const ts = Math.min(event.origin_server_ts, now)
      byUser.set(event.sender, Math.max(byUser.get(event.sender) ?? 0, ts))
      likes.set(relation.event_id, byUser)
    } else if (
      event.type === 'm.room.message' &&
      relation.rel_type === 'm.thread' &&
      typeof event.content.body === 'string'
    ) {
      replies.set(relation.event_id, [
        ...(replies.get(relation.event_id) ?? []),
        { userId: event.sender, ts: Math.min(event.origin_server_ts, now) },
      ])
    }
  }
  const authors = [
    ...new Set(events.filter((e) => e.type === 'au.heard.post').map((e) => e.sender)),
  ]
  return authors
    .flatMap((author) =>
      // Same-author edits only, exactly as public profiles resolve them.
      resolvePublicPosts(events, author, false).map((post) => {
        const original = events.find((e) => e.event_id === post.eventId)
        const member = members[author]
        return {
          ...post,
          roomId: herd.roomId,
          herdName: herd.name,
          author,
          ...(member?.display_name ? { authorName: member.display_name } : {}),
          authorAvatarUrl: member?.avatar_url?.startsWith('mxc://') ? member.avatar_url : null,
          ...(original?.content.question === true ? { question: true } : {}),
          likes: [...(likes.get(post.eventId) ?? [])].map(([userId, ts]) => ({ userId, ts })),
          comments: replies.get(post.eventId) ?? [],
        }
      }),
    )
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_POSTS_PER_HERD)
}

/** One public herd's recent posts, or null when the herd is not public. */
export async function loadPublicHerdPosts(
  deps: HerdFeedDeps,
  herd: PublicHerd,
): Promise<PublicHerdPost[] | null> {
  if (!(await isPublicHerd(deps, herd.roomId))) return null
  const filter = encodeURIComponent(
    JSON.stringify({ types: ['au.heard.post', 'm.reaction', 'm.room.message'] }),
  )
  const [messages, joined] = await Promise.all([
    deps.get(`${room(herd.roomId)}/messages?dir=b&limit=${MAX_EVENTS}&filter=${filter}`),
    deps.get(`${room(herd.roomId)}/joined_members`),
  ])
  const chunk = (await json<{ chunk?: PublicEvent[] }>(messages))?.chunk
  if (!Array.isArray(chunk)) return null
  const members =
    (
      await json<{
        joined?: Record<string, { display_name?: string | null; avatar_url?: string | null }>
      }>(joined)
    )?.joined ?? {}
  return herdPostsFromEvents(herd, chunk, members, deps.now())
}

/** Every listed public herd's recent posts, newest first and capped. */
export async function loadHerdFeed(deps: HerdFeedDeps): Promise<PublicHerdPost[]> {
  const herds = await deps.listedHerds(MAX_HERDS)
  const out: PublicHerdPost[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, herds.length) }, async () => {
      while (next < herds.length) {
        const herd = herds[next++]!
        const posts = await loadPublicHerdPosts(deps, herd).catch(() => null)
        if (posts) out.push(...posts)
      }
    }),
  )
  return out.sort((a, b) => b.ts - a.ts).slice(0, MAX_FEED_POSTS)
}

let cache: { at: number; posts: Promise<PublicHerdPost[]> } | null = null

/** Shared, single-flight cache: one read per CACHE_MS however many people open the feed. */
export function cachedHerdFeed(deps: HerdFeedDeps): Promise<PublicHerdPost[]> {
  if (cache && deps.now() - cache.at < CACHE_MS) return cache.posts
  const posts = loadHerdFeed(deps)
  const entry = { at: deps.now(), posts }
  cache = entry
  posts.catch(() => {
    if (cache === entry) cache = null
  })
  return posts
}

export function clearHerdFeedCache(): void {
  cache = null
}
