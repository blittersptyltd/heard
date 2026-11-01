import {
  connections,
  isPublicProfileRoomOf,
  profileOwner,
  unfollowedPublic,
  type HeardClient,
  type HeardPost,
} from '@heard/core'
import type { FeedSwipeDirection } from '@/lib/client/feed-swipe'

/** Home's three views, in swipe-left order. */
export const HOME_VIEWS = ['main', 'following', 'connections'] as const
export type HomeView = (typeof HOME_VIEWS)[number]

export const HOME_VIEW_LABELS: Record<HomeView, string> = {
  main: 'All',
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
 * Right goes back one view and stops at All.
 */
export function homeSwipe(view: HomeView, direction: FeedSwipeDirection): HomeView | null {
  const index = HOME_VIEWS.indexOf(view)
  if (direction === 'left') return HOME_VIEWS[index + 1] ?? null
  return HOME_VIEWS[index - 1] ?? null
}

export interface HomeRelationships {
  followed: ReadonlySet<string>
  connected: ReadonlySet<string>
}

/** Filter only posts already available to the signed-in client; never expand room access.
 * Relationships select authors, independently of a post's audience or encryption.
 */
export function homeViewPosts(
  posts: readonly HeardPost[],
  view: HomeView,
  me: string,
  relationships: HomeRelationships,
): HeardPost[] {
  if (view === 'main') return [...posts]
  const authors = view === 'following' ? relationships.followed : relationships.connected
  return posts.filter((post) => post.author !== me && authors.has(post.author))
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
  return { followed, connected: new Set(connections(heard.matrix).map(({ userId }) => userId)) }
}

/** Herds wraps round its seven filters on swipe left; Home does not. */
export function nextInCycle<T>(values: readonly T[], current: T): T {
  const index = values.indexOf(current)
  return values[(index + 1) % values.length]!
}
