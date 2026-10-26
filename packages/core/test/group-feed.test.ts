import { describe, expect, it } from 'vitest'
import { rankGroupPost, sortGroupPosts } from '../src/group-feed.js'
import type { HeardPost } from '../src/posts.js'

const HOUR = 3_600_000
const NOW = 1000 * HOUR
const post = (id: string, age: number): HeardPost => ({
  roomId: '!group:local',
  eventId: id,
  author: '@member:local',
  body: id,
  ts: NOW - age * HOUR,
  wasEncrypted: true,
  images: [],
  mentions: [],
})
const ids = (posts: HeardPost[]) => posts.map((p) => p.eventId)

describe('group feed ranking', () => {
  it('distinguishes newest content, a revived discussion, fresh momentum and lifetime engagement', () => {
    const ranks = [
      rankGroupPost(post('new', 0), [], [], NOW),
      rankGroupPost(post('revived', 100), [NOW], [], NOW),
      rankGroupPost(post('hot', 1), [NOW - 100], Array(8).fill(NOW - 100), NOW),
      rankGroupPost(post('classic', 500), Array(100).fill(NOW - 200 * HOUR), [], NOW),
    ]
    expect(ids(sortGroupPosts(ranks, 'new'))[0]).toBe('new')
    expect(ids(sortGroupPosts(ranks, 'active'))).toEqual(['new', 'revived', 'hot', 'classic'])
    expect(ids(sortGroupPosts(ranks, 'hot'))[0]).toBe('hot')
    expect(ids(sortGroupPosts(ranks, 'top'))[0]).toBe('classic')
    // The same post cools over time; old and future reactions cannot inflate Hot.
    const item = post('hot', 1)
    expect(rankGroupPost(item, [], [NOW - 49 * HOUR, NOW + HOUR], NOW).hot).toBe(
      rankGroupPost(item, [], [], NOW).hot,
    )
    expect(rankGroupPost(item, [], [NOW], NOW + 49 * HOUR).hot).toBeLessThan(
      rankGroupPost(item, [], [NOW], NOW).hot,
    )
  })
  it('breaks score ties by recency, then stable event id without mutating the input', () => {
    const ranks = ['b', 'a'].map((id) => rankGroupPost(post(id, 1), [], [], NOW))
    expect(ids(sortGroupPosts(ranks, 'top'))).toEqual(['a', 'b'])
    expect(ranks[0]!.post.eventId).toBe('b')
  })
})
