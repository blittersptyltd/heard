import { commentCount, reactions, type HeardClient, type HeardPost } from '@heard/core'
import { remoteComments } from './remote-counts'

export const frequencies = {
  all: 'Show all posts',
  latest: 'Latest post only',
  daily: 'One post per day',
  highlights: 'Highlights',
  hidden: 'Hide from Latest',
} as const
export type Frequency = keyof typeof frequencies

// Use the same identifiers as the repost preference. Separate account-data events
// keep changes to different follows and to repost visibility independent.
type Key = `au.heard.latest.${string}`
type Preferences = {
  getAccountData(key: Key): { getContent(): { mode?: unknown } | undefined } | undefined
  setAccountData(key: Key, content: { mode: Frequency }): Promise<unknown>
}
function preferences(heard: HeardClient) {
  // This web-only event is outside the shared SDK's registered event types.
  return heard.matrix as unknown as Preferences
}

function key(source: string): Key {
  return `au.heard.latest.${encodeURIComponent(source)}`
}

export function frequency(heard: HeardClient, source: string): Frequency {
  const mode = preferences(heard).getAccountData(key(source))?.getContent()?.mode
  return mode === 'latest' || mode === 'daily' || mode === 'highlights' || mode === 'hidden'
    ? mode
    : 'all'
}

export function saveFrequency(heard: HeardClient, source: string, mode: Frequency) {
  return preferences(heard).setAccountData(key(source), { mode })
}

// Compare only counts already available in the feed. Opening a discussion
// or requesting one for every hidden post would make selection depend on scrolling.
function engagement(post: HeardPost, heard: HeardClient) {
  const remote = post.remote
  if (remote) {
    return (remote.totals?.likes ?? remote.engagement?.likes ?? 0) + remoteComments(remote)
  }
  const room = heard.matrix.getRoom(post.roomId)
  if (!room) return (post.publicCounts?.likes ?? 0) + (post.publicCounts?.comments ?? 0)
  const likes = reactions(room, post.eventId, heard.userId).find((t) => t.key === '❤️')
  return (likes?.count ?? 0) + commentCount(room, post.eventId)
}

// Input is newest first, after all eligibility, repost, media and human filters.
// A repost belongs to the account that brought it into Latest.
export function latestPosts(posts: HeardPost[], heard: HeardClient, now = Date.now()) {
  const modes = new Map<string, Frequency>()
  const seen = new Set<string>()
  const best = new Map<string, { index: number; score: number }>()
  const cutoff = now - 24 * 60 * 60 * 1000
  const keep = posts.map((post, index) => {
    const source = post.remote?.subscription ?? post.author
    if (source === heard.userId) return true
    let mode = modes.get(source)
    if (!mode) {
      mode = frequency(heard, source)
      modes.set(source, mode)
    }
    if (mode === 'all') return true
    if (mode === 'hidden') return false
    if (mode === 'highlights' && post.ts > cutoff && post.ts <= now) {
      const score = engagement(post, heard)
      // Include the newest in the comparison. Ties favour recency.
      if (score > (best.get(source)?.score ?? 0)) best.set(source, { index, score })
    }
    const bucket = mode === 'daily' ? source + '\n' + new Date(post.ts).toDateString() : source
    if (seen.has(bucket)) return false
    seen.add(bucket)
    return true
  })
  for (const { index } of best.values()) keep[index] = true
  return posts.filter((_, index) => keep[index])
}
