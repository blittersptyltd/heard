import { describe, expect, it } from 'vitest'
import {
  HERD_FEED_FILTERS,
  HERD_MIX_POOL,
  herdPostStats,
  isHerdFeedFilter,
  rankHerdFeed,
  type HerdFeedItem,
} from '../src/herd-feed.js'
import type { HeardPost } from '../src/posts.js'

const HOUR = 3_600_000
const NOW = 1000 * HOUR
const post = (id: string, age: number, roomId = '!herd:local'): HeardPost => ({
  roomId,
  eventId: `$${id}`,
  author: '@member:local',
  body: id,
  ts: NOW - age * HOUR,
  wasEncrypted: false,
  images: [],
  mentions: [],
})
const item = (
  id: string,
  age: number,
  likes: number[] = [],
  comments: number[] = [],
  roomId?: string,
): HerdFeedItem => {
  const p = post(id, age, roomId)
  return { post: p, stats: herdPostStats(p, likes, comments, NOW) }
}
const ids = (posts: HeardPost[]) => posts.map((p) => p.body)
const times = (count: number, ago: number) => Array(count).fill(NOW - ago * HOUR)

const items = [
  item('fresh', 0),
  item('buzzing', 3, times(6, 1), times(3, 1)),
  item('classic', 200, times(40, 150), times(10, 150)),
  item('loved', 30, times(12, 20)),
  item('ancient', 24 * 30, times(2, 24 * 29)),
]

describe('herd feed filters', () => {
  it('knows its filters', () => {
    expect(HERD_FEED_FILTERS).toEqual([
      'all',
      'trending',
      'liked',
      'latest',
      'random',
      'followed',
      'followed-mix',
    ])
    expect(isHerdFeedFilter('trending')).toBe(true)
    expect(isHerdFeedFilter('owned')).toBe(false)
  })

  it('Latest is newest first; Liked is most likes, then comments', () => {
    expect(ids(rankHerdFeed(items, 'latest', { now: NOW }))).toEqual([
      'fresh',
      'buzzing',
      'loved',
      'classic',
      'ancient',
    ])
    expect(ids(rankHerdFeed(items, 'liked', { now: NOW })).slice(0, 3)).toEqual([
      'classic',
      'loved',
      'buzzing',
    ])
  })

  it('Trending favours recent engagement; All balances engagement and age', () => {
    expect(ids(rankHerdFeed(items, 'trending', { now: NOW }))[0]).toBe('buzzing')
    const all = ids(rankHerdFeed(items, 'all', { now: NOW }))
    expect(all[0]).toBe('buzzing')
    expect(all.indexOf('classic')).toBeLessThan(all.indexOf('ancient'))
    // Old likes do not count as trending, and future-dated ones (clock skew) count as now.
    const stats = herdPostStats(post('x', 1), [NOW - 49 * HOUR, NOW + HOUR], [], NOW)
    expect(stats).toMatchObject({ likes: 2, recentLikes: 1, lastActivity: NOW })
  })

  it('Random is a stable shuffle of recent posts that changes with the seed', () => {
    const many = Array.from({ length: 30 }, (_, i) => item(`p${i}`, i))
    const a = ids(rankHerdFeed(many, 'random', { now: NOW, seed: 'a' }))
    expect(ids(rankHerdFeed(many, 'random', { now: NOW, seed: 'a' }))).toEqual(a)
    expect(ids(rankHerdFeed(many, 'random', { now: NOW, seed: 'b' }))).not.toEqual(a)
    expect([...a].sort()).toEqual([...ids(many.map((m) => m.post))].sort())
    expect(ids(rankHerdFeed(items, 'random', { now: NOW, seed: 'a' }))).not.toContain('ancient')
  })

  it('Followed and Followed Mix only show followed herds', () => {
    const followed = new Set(['!followed:local'])
    const mixed = [
      ...items,
      item('mine-new', 1, [], [], '!followed:local'),
      item('mine-popular', 5, times(9, 2), [], '!followed:local'),
    ]
    expect(ids(rankHerdFeed(mixed, 'followed', { now: NOW, followed }))).toEqual([
      'mine-new',
      'mine-popular',
    ])
    expect(ids(rankHerdFeed(mixed, 'followed-mix', { now: NOW, followed })).sort()).toEqual([
      'mine-new',
      'mine-popular',
    ])
    expect(rankHerdFeed(mixed, 'followed', { now: NOW })).toEqual([])
  })

  it('Followed Mix samples from the popular pool and tends to put popular posts first', () => {
    const followed = new Set(['!f:local'])
    const pool = Array.from({ length: HERD_MIX_POOL + 20 }, (_, i) =>
      item(`p${i}`, 2, i === 0 ? times(50, 1) : [], [], '!f:local'),
    )
    let popularFirst = 0
    for (let s = 0; s < 40; s++) {
      const ranked = rankHerdFeed(pool, 'followed-mix', { now: NOW, followed, seed: `s${s}` })
      expect(ranked).toHaveLength(HERD_MIX_POOL)
      if (ranked.slice(0, 5).some((p) => p.body === 'p0')) popularFirst += 1
    }
    expect(popularFirst).toBeGreaterThan(30)
  })

  it('drops duplicates of the same post', () => {
    expect(rankHerdFeed([items[0]!, items[0]!], 'latest', { now: NOW })).toHaveLength(1)
  })
})
