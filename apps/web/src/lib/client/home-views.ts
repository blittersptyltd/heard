import { heardGroupState, type HeardClient, type HeardPost } from '@heard/core'
import type { FeedSwipeDirection } from '@/lib/client/feed-swipe'

/** Home's three views, in swipe-left order. */
export const HOME_VIEWS = ['main', 'following', 'connections'] as const
export type HomeView = (typeof HOME_VIEWS)[number]

export const HOME_VIEW_LABELS: Record<HomeView, string> = {
  main: 'Main feed',
  following: 'People I follow',
  connections: 'My connections',
}

/** Per device: Home reopens on the view last chosen here. */
export const HOME_VIEW_STORAGE_KEY = 'heard:home-view'

export function isHomeView(value: unknown): value is HomeView {
  return typeof value === 'string' && (HOME_VIEWS as readonly string[]).includes(value)
}

/**
 * What a swipe does on Home. Left moves to the next view and stops at My connections (no wrap).
 * Right goes back one view; on Main feed it opens the You panel.
 */
export function homeSwipe(view: HomeView, direction: FeedSwipeDirection): HomeView | 'you' | null {
  const index = HOME_VIEWS.indexOf(view)
  if (direction === 'left') return HOME_VIEWS[index + 1] ?? null
  return index === 0 ? 'you' : HOME_VIEWS[index - 1]!
}

export type RoomAudience = 'everyone' | 'connections' | null

/**
 * The posts one Home view shows, from the already-decrypted Home feed. Encryption is unchanged:
 * views only filter.
 * - Main feed: everything (ours, connections', and public accounts we follow).
 * - People I follow: other people's public posts, from the public profiles we follow.
 * - My connections: other people's Connections-only posts (end-to-end encrypted rooms).
 */
export function homeViewPosts(
  posts: readonly HeardPost[],
  view: HomeView,
  me: string,
  audienceOf: (roomId: string) => RoomAudience,
): HeardPost[] {
  if (view === 'main') return [...posts]
  const wanted: RoomAudience = view === 'following' ? 'everyone' : 'connections'
  return posts.filter((post) => post.author !== me && audienceOf(post.roomId) === wanted)
}

/** Room audience lookup over the live Matrix client. */
export function roomAudience(heard: HeardClient): (roomId: string) => RoomAudience {
  return (roomId) => {
    const room = heard.matrix.getRoom(roomId)
    const state = room ? heardGroupState(room) : null
    if (state?.kind !== 'profile') return null
    return state.audience === 'everyone' ? 'everyone' : 'connections'
  }
}

/** Herds wraps round its seven filters on swipe left; Home does not. */
export function nextInCycle<T>(values: readonly T[], current: T): T {
  const index = values.indexOf(current)
  return values[(index + 1) % values.length]!
}
