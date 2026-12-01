import {
  connections,
  privateAgentIds,
  localHerdFeedItems,
  rankHerdFeed,
  type HerdFeedItem,
  isPublicProfileRoomOf,
  profileOwner,
  unfollowedPublic,
  type HeardClient,
  type HeardPost,
} from '@heard/core'
import { isPrivateAgentAccount } from '@/lib/agent-role'
import type { FeedSwipeDirection } from '@/lib/client/feed-swipe'

/** Home views in swipe-left order. Keep main as the stored key for Latest. */
export const HOME_VIEWS = [
  'main',
  'trending',
  'liked',
  'saved',
  'following',
  'followed-mix',
  'connections',
] as const
export type HomeView = (typeof HOME_VIEWS)[number]

export const HOME_VIEW_LABELS: Record<HomeView, string> = {
  main: 'Latest',
  trending: 'Trending',
  liked: 'Liked',
  saved: 'Saved',
  'followed-mix': 'Followed Mix',
  following: 'Followed',
  connections: 'Connected',
}

/** Per device: Home reopens on the view last chosen here. */
export const HOME_VIEW_STORAGE_KEY = 'heard:home-view'

export function isHomeView(value: unknown): value is HomeView {
  return typeof value === 'string' && (HOME_VIEWS as readonly string[]).includes(value)
}

/**
 * What a swipe does on Home. Left moves to the next view and stops at Connected (no wrap).
 * Right goes back one view and stops at Latest.
 */
export function homeSwipe(view: HomeView, direction: FeedSwipeDirection): HomeView | null {
  const index = HOME_VIEWS.indexOf(view)
  if (direction === 'left') return HOME_VIEWS[index + 1] ?? null
  return HOME_VIEWS[index - 1] ?? null
}

export interface HomeRelationships {
  followed: ReadonlySet<string>
  connected: ReadonlySet<string>
  privateAgents?: ReadonlySet<string>
}

/** Filter only posts already available to the signed-in client; never expand room access.
 * Relationships select authors, independently of a post's audience or encryption.
 */
export function homeViewPosts(
  posts: readonly HeardPost[],
  view: Exclude<HomeView, 'saved'>,
  me: string,
  relationships: HomeRelationships,
  options: { items?: HerdFeedItem[]; now?: number; seed?: string } = {},
): HeardPost[] {
  const privateIds = relationships.privateAgents ?? new Set<string>()
  const visible = posts.filter((post) => !isPrivateAgentAccount(post.author, privateIds))
  const authors = view === 'connections' ? relationships.connected : relationships.followed
  const selected =
    view === 'following' || view === 'connections' || view === 'followed-mix'
      ? visible.filter((post) => post.author !== me && authors.has(post.author))
      : visible
  if (view === 'main' || view === 'following' || view === 'connections') {
    return [...selected].sort((a, b) => b.ts - a.ts)
  }
  const byId = new Map(
    (options.items ?? []).map((item) => [`${item.post.roomId}:${item.post.eventId}`, item]),
  )
  const items = selected.map((post) => ({
    post,
    likes: byId.get(`${post.roomId}:${post.eventId}`)?.likes ?? [],
    comments: byId.get(`${post.roomId}:${post.eventId}`)?.comments ?? [],
  }))
  return rankHerdFeed(items, view, {
    ...options,
    viewer: me,
    followed: new Set(selected.map((post) => post.roomId)),
  })
}

/** Read interaction metadata locally; private profile activity never leaves the device. */
export function homeFeedItems(heard: HeardClient, posts: readonly HeardPost[]): HerdFeedItem[] {
  return [...new Set(posts.map((post) => post.roomId))].flatMap((id) => {
    const room = heard.matrix.getRoom(id)
    return room ? localHerdFeedItems(room) : []
  })
}

/** Use the same connection model as People; following means a joined public profile. */
export function homeRelationships(heard: HeardClient): HomeRelationships {
  const followed = new Set<string>()
  const unfollowed = unfollowedPublic(heard.matrix)
  for (const room of heard.matrix.getRooms()) {
    const owner = profileOwner(room)
    if (
      owner &&
      owner !== heard.userId &&
      !unfollowed.has(owner) &&
      room.getMyMembership() === 'join' &&
      isPublicProfileRoomOf(room, owner)
    )
      followed.add(owner)
  }
  return {
    followed,
    connected: new Set(connections(heard.matrix).map(({ userId }) => userId)),
    privateAgents: privateAgentIds(heard.matrix),
  }
}

/** Herds wraps round its seven filters on swipe left; Home does not. */
export function nextInCycle<T>(values: readonly T[], current: T): T {
  const index = values.indexOf(current)
  return values[(index + 1) % values.length]!
}
