import { describe, expect, it } from 'vitest'
import type { HeardPost } from '@heard/core'
import {
  HOME_VIEWS,
  HOME_VIEW_LABELS,
  homeSwipe,
  homeViewPosts,
  isHomeView,
  nextInCycle,
  type RoomAudience,
} from './home-views'

const me = '@brad:heardme.app'
const post = (eventId: string, roomId: string, author: string) =>
  ({
    eventId,
    roomId,
    author,
    body: eventId,
    ts: 0,
    wasEncrypted: false,
    images: [],
    mentions: [],
  }) as HeardPost
const rooms: Record<string, RoomAudience> = {
  '!mine': 'connections',
  '!minePublic': 'everyone',
  '!amyPrivate': 'connections',
  '!gavPublic': 'everyone',
}
const audienceOf = (roomId: string) => rooms[roomId] ?? null
const posts = [
  post('own', '!mine', me),
  post('ownPublic', '!minePublic', me),
  post('amy', '!amyPrivate', '@amy:heardme.app'),
  post('gav', '!gavPublic', '@gav:heardme.app'),
]

describe('Home views', () => {
  it('are Main feed, People I follow and My connections, in swipe order', () => {
    expect(HOME_VIEWS.map((view) => HOME_VIEW_LABELS[view])).toEqual([
      'Main feed',
      'People I follow',
      'My connections',
    ])
  })
  it('swipe left moves on and stops at My connections (no wrap)', () => {
    expect(homeSwipe('main', 'left')).toBe('following')
    expect(homeSwipe('following', 'left')).toBe('connections')
    expect(homeSwipe('connections', 'left')).toBeNull()
  })
  it('swipe right goes back one view; on Main feed it opens You', () => {
    expect(homeSwipe('connections', 'right')).toBe('following')
    expect(homeSwipe('following', 'right')).toBe('main')
    expect(homeSwipe('main', 'right')).toBe('you')
  })
  it('Main feed shows everything', () => {
    expect(homeViewPosts(posts, 'main', me, audienceOf).map((p) => p.eventId)).toEqual([
      'own',
      'ownPublic',
      'amy',
      'gav',
    ])
  })
  it('People I follow shows other people’s public posts', () => {
    expect(homeViewPosts(posts, 'following', me, audienceOf).map((p) => p.eventId)).toEqual(['gav'])
  })
  it('My connections shows other people’s Connections-only posts', () => {
    expect(homeViewPosts(posts, 'connections', me, audienceOf).map((p) => p.eventId)).toEqual([
      'amy',
    ])
  })
  it('only accepts known views from storage', () => {
    expect(isHomeView('connections')).toBe(true)
    expect(isHomeView('herds')).toBe(false)
    expect(isHomeView(null)).toBe(false)
  })
  it('Herds filters wrap round', () => {
    expect(nextInCycle(['all', 'trending', 'liked'], 'liked')).toBe('all')
    expect(nextInCycle(['all', 'trending', 'liked'], 'all')).toBe('trending')
  })
})
