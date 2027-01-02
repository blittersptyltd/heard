import { describe, expect, it } from 'vitest'
import { initialPolicy, refusal } from '@/lib/automation'
import { humanOnlyPosts, mediaOnlyPosts } from './herd-feed'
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
  type RemotePost,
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
  it('include Latest and ranked views, in swipe order', () => {
    expect(HOME_VIEWS.map((view) => HOME_VIEW_LABELS[view])).toEqual([
      'Latest',
      'Trending',
      'Liked',
      'Saved',
      'Followed',
      'Connected',
    ])
  })
  it('swipe left moves on and stops at Connected (no wrap)', () => {
    expect(homeSwipe('main', 'left')).toBe('trending')
    expect(homeSwipe('following', 'left')).toBe('connections')
    expect(isHomeView('followed-mix')).toBe(false)
    expect(homeSwipe('connections', 'left')).toBeNull()
  })
  it('swipe right goes back one view and stops at All', () => {
    expect(homeSwipe('connections', 'right')).toBe('following')
    expect(homeSwipe('following', 'right')).toBe('saved')
    expect(homeSwipe('saved', 'right')).toBe('liked')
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
  it('Communities filters wrap round', () => {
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

  it('separates public follows from connections and ignores left, invited and community rooms', () => {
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

describe('Home ranking', () => {
  const now = 1000000000
  const fresh = { ...posts[3]!, ts: now - 1000 }
  const older = { ...posts[4]!, ts: now - 100000 }
  const items = [
    { post: fresh, likes: [], comments: [] },
    {
      post: older,
      likes: [
        { userId: me, ts: now - 500 },
        { userId: '@other:heardme.app', ts: now - 500 },
      ],
      comments: [],
    },
  ]
  it('Latest sorts by publication time and Liked/Trending use interaction metadata', () => {
    expect(homeViewPosts([older, fresh], 'main', me, relationships)).toEqual([fresh, older])
    for (const view of ['liked', 'trending'] as const) {
      expect(homeViewPosts([fresh, older], view, me, relationships, { items, now })).toEqual([
        older,
      ])
    }
  })
  it('Followed Mix stays within followed authors and never adds unavailable posts', () => {
    const options = { items, now, seed: 'stable' }
    const mix = homeViewPosts([fresh, older, posts[2]!], 'followed-mix', me, relationships, options)
    expect(new Set(mix.map((post) => post.eventId))).toEqual(
      new Set([fresh.eventId, older.eventId]),
    )
    expect(homeViewPosts([fresh], 'liked', me, relationships, options)).toEqual([])
  })
})

describe('private identities stay out of People feeds', () => {
  it('excludes cached private and assistant posts across every view, preserving owner-authored posts', () => {
    const privateIds = [
      '@ai.hm_cddafebcbabb0f8c0614:heardme.app',
      '@agent.brad.writer:heardme.app',
      '@ai.legacy_private:heardme.app',
    ]
    const publicAuthor = '@ai.public:heardme.app'
    const all = [
      ...privateIds.map((id) => post(id, '!cachedProfile', id)),
      post('public', '!public', publicAuthor),
      post('owner-via-assistant', '!mine', me),
    ]
    const relationships = {
      followed: new Set([...privateIds, publicAuthor, me]),
      connected: new Set([...privateIds, publicAuthor, me]),
      privateAgents: new Set([privateIds[2]!]),
    }
    for (const view of HOME_VIEWS.filter((view) => view !== 'saved')) {
      const shown = homeViewPosts(all, view, me, relationships)
      expect(shown.some((p) => privateIds.includes(p.author))).toBe(false)
    }
    expect(homeViewPosts(all, 'main', me, relationships).map((p) => p.eventId)).toEqual([
      'public',
      'owner-via-assistant',
    ])
  })
})

it('filters only the selected sharer, including live reposts, without suppressing originals or personal reposts', () => {
  const local = '@gav:heardme.app'
  const author = 'https://remote.example/users/river'
  const original = {
    ...post('original', '', author),
    remote: { subscription: 'river', author, href: author, photos: [] },
  }
  const boost = {
    ...original,
    eventId: 'boost',
    remote: {
      ...original.remote,
      subscription: 'a',
      repostedBy: { actor: 'https://town.example/users/alex', handle: 'alex@town.example' },
    },
  }
  const other = {
    ...boost,
    eventId: 'other',
    remote: {
      ...boost.remote,
      subscription: 'b',
      repostedBy: { actor: 'https://town.example/users/sam', handle: 'sam@town.example' },
    },
  }
  const native = { ...post('local', '!public', local), repost: { author, href: author } }
  const own = { ...native, eventId: 'own', author: me }
  const feed = [original, boost, other, native, own, post('direct', '!public', local)]
  const options = { showReposts: (id: string) => !['a', local].includes(id) }
  expect(homeViewPosts(feed, 'main', me, relationships)).toHaveLength(6)
  expect(homeViewPosts(feed, 'main', me, relationships, options).map((p) => p.eventId)).toEqual([
    'original',
    'other',
    'own',
    'direct',
  ])
  expect(
    homeViewPosts(feed, 'following', me, relationships, options).map((p) => p.eventId),
  ).toEqual(['original', 'other', 'direct'])
})

describe('Human on Home', () => {
  const remote = (id: string, author: string): RemotePost => ({
    activity_id: id,
    object_id: id,
    subscription: id,
    author,
    href: author + '/posts/' + id,
    published: '2026-12-27T00:00:00Z',
    body: id,
    photos: [],
  })
  const chuck = 'https://blitters.example/ap/chuck'
  const river = 'https://town.example/users/river'
  const service = 'https://town.example/users/weather'
  const nonPeople = new Set([service])
  const local = post('local', '!local', '@gav:heardme.app')
  const photo = {
    ...remote('photo', river),
    photos: [{ src: 'https://town.example/photo', alt: 'Sea' }],
    engagement: {
      liked: true,
      liked_at: '2026-12-28T00:00:00Z',
      likes: 1,
      comments: 0,
      reposts: 0,
      reposted: false,
    },
  }
  const boost = (id: string, actor: string) => ({
    ...remote(id, river),
    object_id: 'other',
    repostedBy: { actor, handle: 'user@example.org' },
  })
  const options = {
    remotePosts: [
      remote('chuck', chuck),
      photo,
      remote('bot', service),
      remote('persona', 'https://blitters.example/ap/ai.summer'),
      remote('agent', 'https://blitters.example/ap/agent.reader.writer'),
      remote('other-network', 'https://ai.example/users/ai.fan'),
      boost('human-boost', chuck),
      boost('bot-boost', service),
      boost('muted', chuck),
    ],
    showReposts: (source: string) => source !== 'muted',
    now: Date.parse('2026-12-29T00:00:00Z'),
  }
  it.each(['main', 'following'] as const)(
    'includes federated people and respects repost preferences in %s',
    (view) => {
      const feed = homeViewPosts([local], view, me, relationships, options)
      const people = humanOnlyPosts(feed, nonPeople)
      expect(people.map((p) => p.eventId)).toEqual([
        'chuck',
        'photo',
        'other-network',
        'human-boost',
        'local',
      ])
      expect(mediaOnlyPosts(people).map((p) => p.eventId)).toEqual(['photo'])
      expect(feed.map((p) => p.eventId)).toContain('bot')
      expect(humanOnlyPosts(feed).map((p) => p.eventId)).toContain('bot')
    },
  )
  it('keeps liked remote posts in Liked without adding subscriptions to Connected or Trending', () => {
    const liked = homeViewPosts([], 'liked', me, relationships, options)
    expect(humanOnlyPosts(liked, nonPeople).map((p) => p.eventId)).toEqual(['photo'])
    for (const view of ['connections', 'trending'] as const) {
      expect(homeViewPosts([], view, me, relationships, options)).toEqual([])
    }
  })
  it.each(['approved', 'all'] as const)(
    'excludes permitted automation under %s without hiding manual posts by the same author',
    (automation) => {
      const actor = '@weather:local'
      const policy = {
        ...initialPolicy('local'),
        automation,
        approved: automation === 'approved' ? [actor] : [],
      }
      const disclosure = { automated: true }
      expect(refusal(policy, { actor, origin: disclosure, post: true })).toBeUndefined()
      const manual = { ...local, author: actor }
      const feed = [
        manual,
        { ...manual, eventId: 'scheduled', disclosure },
        { ...manual, eventId: 'via', via: { agentUserId: actor } },
        { ...manual, eventId: 'assistant', disclosure: { assistant: true } },
        { ...local, eventId: 'boost', repost: { author: actor, href: river, disclosure } },
      ]
      expect(humanOnlyPosts(feed)).toEqual([manual])
      expect(feed).toHaveLength(5)
    },
  )

  it.each(['main', 'following', 'liked'] as const)(
    'checks federated origin before applying Media on %s',
    (view) => {
      const remotePosts = [
        photo,
        {
          ...photo,
          activity_id: 'automatic',
          object_id: 'automatic',
          disclosure: { automated: true },
        },
        {
          ...photo,
          ...boost('assisted', chuck),
          photos: photo.photos,
          disclosure: { assistant: true },
        },
      ]
      const feed = homeViewPosts([], view, me, relationships, { ...options, remotePosts })
      expect(mediaOnlyPosts(feed)).toHaveLength(3)
      expect(mediaOnlyPosts(humanOnlyPosts(feed)).map((p) => p.eventId)).toEqual(['photo'])
    },
  )

  it('checks the original author of a local repost', () => {
    const reposts = [chuck, service, '@ai.salem:local'].map((author) => ({
      ...local,
      repost: { author, href: author },
    }))
    expect(humanOnlyPosts(reposts, nonPeople)).toEqual([reposts[0]])
  })
})
