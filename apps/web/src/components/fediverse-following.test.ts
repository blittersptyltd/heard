import { expect, it } from 'vitest'
import { attributeReposts, withEngagement } from './fediverse-following'

it('applies only the change in local reactions, without double counting a broadcast echo', () => {
  const engagement = { likes: 3, reposts: 2, comments: 0, liked: false, reposted: false }
  const post = {
    activity_id: 'a',
    subscription: 'sub',
    author: 'reader',
    href: '',
    object_id: 'note',
    body: 'post',
    published: '',
    photos: [],
    engagement,
    totals: { likes: 26, reposts: 6, visible: 5 },
  }
  const toggled = { ...engagement, likes: 4, liked: true }
  const own = withEngagement(post, toggled, false)
  const echo = withEngagement(own, toggled, true)
  expect(echo.totals).toEqual({ likes: 27, reposts: 6, visible: 5 })
  expect(echo.discussionRevision).toBe(1)
  const next = withEngagement(echo, { ...toggled, reposts: 3, comments: 1 }, true)
  expect(next.engagement?.comments).toBe(1)
  expect(next.totals).toEqual({ likes: 27, reposts: 7, visible: 5 })
  expect(withEngagement(next, engagement, true).totals).toEqual(post.totals)
})

it('credits the accepted subscription that carried each Announce and leaves original Notes alone', () => {
  const source = {
    id: 'a',
    handle: 'alex@town.example',
    actor: 'https://town.example/users/alex',
    state: 'accepted',
  }
  const other = {
    ...source,
    id: 'b',
    handle: 'other@town.example',
    actor: 'https://town.example/users/other',
  }
  const post = {
    subscription: 'a',
    activity_id: 'note',
    object_id: 'note',
    author: source.actor,
    href: 'https://town.example/@alex/1',
    body: 'Hello',
    published: '',
    photos: [],
  }
  const boost = { ...post, activity_id: 'boost', author: 'https://elsewhere.example/users/river' }
  const rows = attributeReposts(
    [post, boost, { ...boost, subscription: 'b' }, { ...boost, subscription: 'unknown' }],
    [source, other],
  )
  expect(rows[0]).toBe(post)
  expect(rows[1]).toMatchObject({
    ...boost,
    repostedBy: { actor: source.actor, handle: source.handle },
  })
  expect(rows[2]?.repostedBy?.actor).toBe(other.actor)
  expect(rows[3]?.repostedBy).toBeUndefined()
  expect(
    attributeReposts([boost], [{ ...source, state: 'pending' }])[0]?.repostedBy,
  ).toBeUndefined()
  expect(
    withEngagement(
      rows[1]!,
      { likes: 1, comments: 0, reposts: 0, liked: true, reposted: false },
      true,
    ).repostedBy,
  ).toEqual(rows[1]!.repostedBy)
})
