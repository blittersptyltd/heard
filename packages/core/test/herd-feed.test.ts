import { describe, expect, it } from 'vitest'
import {
  HERD_FEED_FILTERS,
  HERD_MIX_POOL,
  HERD_TRENDING_FALLBACK_MS,
  HERD_TRENDING_WINDOW_MS,
  herdPostStats,
  herdTrendingWindow,
  isHerdFeedFilter,
  rankHerdFeed,
  uniqueInteractions,
  type HerdFeedItem,
  type HerdInteraction,
} from '../src/herd-feed.js'
import type { HeardPost } from '../src/posts.js'

const HOUR = 3_600_000
const NOW = 1000 * HOUR
const ME = '@me:local'
const AUTHOR = '@author:local'
const post = (id: string, age: number, roomId = '!herd:local'): HeardPost => ({
  roomId,
  eventId: `$${id}`,
  author: AUTHOR,
  body: id,
  ts: NOW - age * HOUR,
  wasEncrypted: false,
  images: [],
  mentions: [],
})
/** `count` different other people, `ago` hours ago. */
const people = (count: number, ago: number, prefix = 'p'): HerdInteraction[] =>
  Array.from({ length: count }, (_, i) => ({
    userId: `@${prefix}${i}:local`,
    ts: NOW - ago * HOUR,
  }))
const item = (
  id: string,
  age: number,
  likes: HerdInteraction[] = [],
  comments: HerdInteraction[] = [],
  roomId?: string,
): HerdFeedItem => ({ post: post(id, age, roomId), likes, comments })
const ids = (posts: HeardPost[]) => posts.map((p) => p.body)
const rank = (items: HerdFeedItem[], filter: Parameters<typeof rankHerdFeed>[1], extra = {}) =>
  ids(rankHerdFeed(items, filter, { now: NOW, viewer: ME, ...extra }))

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

  it('All balances everyone’s engagement with age; Latest is newest first', () => {
    const items = [
      item('fresh', 0),
      item('buzzing', 3, people(6, 1), people(3, 1, 'c')),
      item('classic', 200, people(40, 150), people(10, 150, 'c')),
      item('ancient', 24 * 30, people(2, 24 * 29)),
    ]
    const all = rank(items, 'all')
    expect(all[0]).toBe('buzzing')
    expect(all.indexOf('classic')).toBeLessThan(all.indexOf('ancient'))
    expect(rank(items, 'latest')).toEqual(['fresh', 'buzzing', 'classic', 'ancient'])
  })

  it('Liked is the posts I liked, most recently liked first', () => {
    const items = [
      item('liked-long-ago', 1, [{ userId: ME, ts: NOW - 50 * HOUR }]),
      item('popular-not-mine', 2, people(30, 1)),
      item('liked-just-now', 300, [...people(2, 1), { userId: ME, ts: NOW - 60_000 }]),
    ]
    expect(rank(items, 'liked')).toEqual(['liked-just-now', 'liked-long-ago'])
    expect(rank(items, 'liked', { viewer: null })).toEqual([])
  })

  it('Trending counts only other people’s recent likes and comments, not mine or the author’s', () => {
    const busy = Array.from({ length: 5 }, (_, i) => item(`busy${i}`, 10, people(1, 1, `b${i}`)))
    const items = [
      ...busy,
      item('others', 2, people(4, 1), people(2, 1, 'c')),
      // Lots of activity, but only from me and the author: not trending.
      item(
        'self',
        1,
        [
          { userId: ME, ts: NOW },
          { userId: AUTHOR, ts: NOW },
        ],
        [{ userId: AUTHOR, ts: NOW }],
      ),
      // Engagement from others, but outside 48 hours.
      item('stale', 100, people(20, 60)),
    ]
    const trending = rank(items, 'trending')
    expect(trending[0]).toBe('others')
    expect(trending).not.toContain('self')
    expect(trending).not.toContain('stale')
    expect(herdTrendingWindow(items, ME, NOW)).toBe(HERD_TRENDING_WINDOW_MS)
  })

  it('Trending widens to 7 days when the last 48 hours are quiet', () => {
    const items = [item('week', 100, people(3, 100)), item('old', 400, people(3, 300))]
    expect(herdTrendingWindow(items, ME, NOW)).toBe(HERD_TRENDING_FALLBACK_MS)
    expect(rank(items, 'trending')).toEqual(['week'])
  })

  it('Random is a stable shuffle of recent posts that changes with the seed', () => {
    const many = Array.from({ length: 30 }, (_, i) => item(`p${i}`, i))
    const a = rank(many, 'random', { seed: 'a' })
    expect(rank(many, 'random', { seed: 'a' })).toEqual(a)
    expect(rank(many, 'random', { seed: 'b' })).not.toEqual(a)
    expect([...a].sort()).toEqual(many.map((m) => m.post.body).sort())
    expect(rank([item('ancient', 24 * 30)], 'random', { seed: 'a' })).toEqual([])
  })

  it('Followed and Followed Mix only show followed herds', () => {
    const followed = new Set(['!followed:local'])
    const mixed = [
      item('elsewhere', 1),
      item('mine-new', 1, [], [], '!followed:local'),
      item('mine-popular', 5, people(9, 2), [], '!followed:local'),
    ]
    expect(rank(mixed, 'followed', { followed })).toEqual(['mine-new', 'mine-popular'])
    expect(rank(mixed, 'followed-mix', { followed }).sort()).toEqual(['mine-new', 'mine-popular'])
    expect(rank(mixed, 'followed')).toEqual([])
  })

  it('Followed Mix favours posts other people engage with, not my own activity', () => {
    const followed = new Set(['!f:local'])
    const pool = Array.from({ length: HERD_MIX_POOL + 20 }, (_, i) =>
      item(
        `p${i}`,
        2,
        i === 0 ? people(50, 1) : i === 1 ? [{ userId: ME, ts: NOW }] : [],
        i === 1 ? Array(30).fill({ userId: AUTHOR, ts: NOW }) : [],
        '!f:local',
      ),
    )
    let popularFirst = 0
    let selfFirst = 0
    for (let s = 0; s < 40; s++) {
      const top = rank(pool, 'followed-mix', { followed, seed: `s${s}` })
      expect(top).toHaveLength(HERD_MIX_POOL)
      if (top.slice(0, 5).includes('p0')) popularFirst += 1
      if (top.slice(0, 5).includes('p1')) selfFirst += 1
    }
    expect(popularFirst).toBeGreaterThan(30)
    expect(selfFirst).toBeLessThan(10)
  })

  it('counts one like per person and separates mine and the author’s', () => {
    const likes = uniqueInteractions(
      [
        { userId: ME, ts: NOW - 10 },
        { userId: ME, ts: NOW - 5 },
        { userId: '@x:local', ts: NOW + HOUR },
      ],
      NOW,
    )
    expect(likes).toHaveLength(2)
    const stats = herdPostStats(
      { post: post('x', 1), likes, comments: [{ userId: AUTHOR, ts: NOW }] },
      ME,
      NOW,
    )
    expect(stats).toEqual({
      likes: 2,
      comments: 1,
      otherLikes: 1,
      otherComments: 0,
      likedByMeAt: NOW - 5,
    })
  })

  it('drops duplicates of the same post', () => {
    const one = item('one', 1)
    expect(rank([one, one], 'latest')).toHaveLength(1)
  })
})
