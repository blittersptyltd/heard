import { describe, expect, it } from 'vitest'
import type { HeardClient, HeardPost } from '@heard/core'
import {
  HOME_VIEWS,
  HOME_VIEW_LABELS,
  homeSwipe,
  homeRelationships,
  homeViewPosts,
  isHomeView,
  nextInCycle,
  type HomeRelationships,
} from './home-views'

const me = '@brad:heardme.app'
const post = (eventId: string, roomId: string, author: string) =>
  ({
    eventId,
    roomId,
    author,
    body: eventId,
    ts: 0,
    wasEncrypted: roomId.includes('Private'),
    images: [],
    mentions: [],
  }) as HeardPost
const relationships: HomeRelationships = {
  followed: new Set(['@gav:heardme.app', '@tilly:heardme.app', '@kirra:heardme.app']),
  connected: new Set(['@amy:heardme.app', '@tilly:heardme.app', '@kirra:heardme.app']),
}
const posts = [
  post('own', '!mine', me),
  post('ownPublic', '!minePublic', me),
  post('amy', '!amyPrivate', '@amy:heardme.app'),
  post('gav', '!gavPublic', '@gav:heardme.app'),
  post('tillyPublic', '!tillyPublic', '@tilly:heardme.app'),
  post('kirraPublic', '!kirraPublic', '@kirra:heardme.app'),
  post('kirraPrivate', '!kirraPrivate', '@kirra:heardme.app'),
  post('unrelated', '!unrelated', '@stranger:heardme.app'),
]

describe('Home views', () => {
  it('are All, Followed and Connected, in swipe order', () => {
    expect(HOME_VIEWS.map((view) => HOME_VIEW_LABELS[view])).toEqual([
      'All',
      'Followed',
      'Connected',
    ])
  })
  it('swipe left moves on and stops at Connected (no wrap)', () => {
    expect(homeSwipe('main', 'left')).toBe('following')
    expect(homeSwipe('following', 'left')).toBe('connections')
    expect(homeSwipe('connections', 'left')).toBeNull()
  })
  it('swipe right goes back one view and stops at All', () => {
    expect(homeSwipe('connections', 'right')).toBe('following')
    expect(homeSwipe('following', 'right')).toBe('main')
    expect(homeSwipe('main', 'right')).toBeNull()
  })
  it('All shows everything', () => {
    expect(homeViewPosts(posts, 'main', me, relationships).map((p) => p.eventId)).toEqual([
      'own',
      'ownPublic',
      'amy',
      'gav',
      'tillyPublic',
      'kirraPublic',
      'kirraPrivate',
      'unrelated',
    ])
  })
  it('Followed selects authors, including their accessible private posts', () => {
    expect(homeViewPosts(posts, 'following', me, relationships).map((p) => p.eventId)).toEqual([
      'gav',
      'tillyPublic',
      'kirraPublic',
      'kirraPrivate',
    ])
  })
  it('Connected includes public and private posts by connected people, not followed-only authors', () => {
    expect(homeViewPosts(posts, 'connections', me, relationships).map((p) => p.eventId)).toEqual([
      'amy',
      'tillyPublic',
      'kirraPublic',
      'kirraPrivate',
    ])
  })
  it('updates when a relationship changes without changing the posts', () => {
    const disconnected = { ...relationships, connected: new Set(['@amy:heardme.app']) }
    expect(homeViewPosts(posts, 'connections', me, disconnected).map((p) => p.eventId)).toEqual([
      'amy',
    ])
    expect(
      homeViewPosts(posts, 'following', me, { ...relationships, followed: new Set() }),
    ).toEqual([])
  })
  it('never adds unavailable posts or includes self in relationship filters', () => {
    const everyone = new Set([me, '@tilly:heardme.app', '@missing:heardme.app'])
    expect(
      homeViewPosts(posts, 'connections', me, { followed: everyone, connected: everyone }).map(
        (p) => p.eventId,
      ),
    ).toEqual(['tillyPublic'])
    expect(homeViewPosts([], 'connections', me, relationships)).toEqual([])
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

// Exercise the real core relationship readers with room state rather than assuming
// an author set: a public follow alone must never become a connection.
describe('Home relationship snapshot', () => {
  function room(owner: string, audience: string, membership = 'join', kind = 'profile') {
    return {
      roomId: `!${owner}-${audience}`,
      getMyMembership: () => membership,
      getJoinedMembers: () => [],
      getMember: () => null,
      currentState: {
        getStateEvents: (type: string) =>
          type === 'm.room.create'
            ? { getSender: () => owner }
            : type === 'au.heard.group'
              ? { getContent: () => ({ kind, audience }) }
              : null,
      },
    }
  }

  it('separates public follows from connections and ignores left, invited and herd rooms', () => {
    const rooms = [
      room(me, 'everyone'),
      room('@tilly:heardme.app', 'everyone'),
      room('@tilly:heardme.app', 'connections'),
      room('@gav:heardme.app', 'everyone'),
      room('@amy:heardme.app', 'connections'),
      room('@left:heardme.app', 'everyone', 'leave'),
      room('@invited:heardme.app', 'everyone', 'invite'),
      room('@herd:heardme.app', 'everyone', 'join', 'shared'),
      room('@unfollowed:heardme.app', 'everyone'),
    ]
    const heard = {
      userId: me,
      matrix: {
        getUserId: () => me,
        getRooms: () => rooms,
        getAccountData: (key: string) =>
          key === 'au.heard.unfollowed_public'
            ? { getContent: () => ({ users: ['@unfollowed:heardme.app'] }) }
            : undefined,
      },
    } as unknown as HeardClient
    const actual = homeRelationships(heard)
    expect([...actual.followed].sort()).toEqual(['@gav:heardme.app', '@tilly:heardme.app'])
    expect([...actual.connected].sort()).toEqual(['@amy:heardme.app', '@tilly:heardme.app'])
  })
})
