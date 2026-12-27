import { expect, it } from 'vitest'
import { actorUrl, discoveryMetadata, herdHandle } from './actors'
import { context, objectId, requestedPostId } from './protocol'
import { localPostRef } from './quotes'
import { interaction } from './interactions'

const local = actorUrl('brad')
const actor = 'https://mastodon.social/ap/users/1234'
const status = actor + '/statuses/7890'
const to = [context + '#Public']
const posts = [{ eventId: '$other' }, { eventId: '$live_1-x', originalId: '$first' }]
const alternate = (url: string) => ({ alternates: { types: { 'application/activity+json': url } } })

it.each(['brad', herdHandle('!room:heardme.app')])(
  'links %s share pages to the resolved public Note',
  (name) => {
    const base = actorUrl(name)
    expect(discoveryMetadata(name, undefined, posts)).toEqual(alternate(base))
    const url = base + '/posts/$live_1-x'
    const legacy = objectId('$live_1-x', base)
    expect(legacy).toBe(base + '/posts/%24live_1-x')
    for (const id of [url, legacy]) expect(requestedPostId(id, '$live_1-x', base)).toBe(id)
    expect(requestedPostId('https://example.org/posts/$bogus', '$live_1-x', base)).toBe(legacy)
    for (const requested of ['$first', '$live_1-x'])
      expect(discoveryMetadata(name, requested, posts)).toEqual(alternate(url))
    for (const requested of ['$hidden', '$first/path', ['$first', '$other'], ''])
      expect(discoveryMetadata(name, requested, posts)).toEqual({})
    expect(discoveryMetadata(name, '$first')).toEqual({})
  },
)

it.each(['%24live_1-x', '$live_1-x'])('accepts the same Mastodon targets for %s', (token) => {
  const object = local + '/posts/' + token
  const note = {
    type: 'Note',
    id: status,
    attributedTo: actor,
    inReplyTo: object,
    to,
    content: '<p>Test</p>',
    published: '2026-12-24T10:00:00Z',
  }
  const base = { actor, object, id: status + '/activity', to }
  for (const [kind, activity] of [
    ['like', { ...base, type: 'Like', id: actor + '#likes/123' }],
    ['repost', { ...base, type: 'Announce', object: { id: object } }],
    ['reply', { ...base, type: 'Create', object: note }],
  ] as const)
    expect(interaction(activity, local)).toMatchObject({
      p_event: '$live_1-x',
      p_actor: actor,
      p_kind: kind,
    })
  expect(localPostRef(object)).toEqual({ actor: 'brad', event: '$live_1-x' })
})
it('rejects foreign, malformed, ambiguous and multiply encoded targets', () => {
  const like = (object: string) =>
    interaction({ actor, id: actor + '#likes/123', type: 'Like', object }, local)
  for (const token of [
    '%2524id',
    '%24id%2Ftest',
    '$%69d',
    '%broken',
    '$id?query',
    '$id#hash',
    '$id/other',
    'id',
    '$',
  ]) {
    const url = local + '/posts/' + token
    expect(like(url)).toBeNull()
    expect(localPostRef(url)).toBeUndefined()
  }
  expect(like(actorUrl('other') + '/posts/$id')).toBeNull()
  expect(like('https://remote.example/ap/brad/posts/$id')).toBeNull()
})
