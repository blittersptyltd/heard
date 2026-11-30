import { describe, expect, it } from 'vitest'
import { interaction } from './interactions'
import { objectId, context } from './protocol'
const author = 'https://mastodon.social/users/reader'
const post = objectId('$demo')
const message = {
  type: 'Note',
  id: author + '/statuses/1',
  attributedTo: author,
  inReplyTo: post,
  to: [context + '#Public'],
  content: '<p>Hi &amp; hello<br>Summer!</p>',
  published: '2026-11-30T12:00:00Z',
}
const create = { type: 'Create', id: message.id + '/activity', actor: author, object: message }
const like = { type: 'Like', id: author + '#likes/1', actor: author, object: post }
describe('inbound public photo interactions', () => {
  it('uses the original event and renders reply HTML as plain text', () => {
    expect(interaction(create)).toMatchObject({
      p_event: '$demo',
      p_body: 'Hi & hello\nSummer!',
      p_actor: author,
      p_object: message.id,
    })
  })
  it('drops private notes and unrelated targets and keeps content warnings', () => {
    expect(interaction({ ...create, object: { ...message, to: [author] } })).toBeNull()
    expect(
      interaction({ ...create, object: { ...message, inReplyTo: 'https://example.org/photo' } }),
    ).toBeNull()
    expect(interaction({ ...create, object: { ...message, summary: 'Spoilers' } })?.p_warning).toBe(
      'Spoilers',
    )
    expect(
      interaction({
        ...create,
        type: 'Update',
        object: { ...message, to: [author], updated: '2026-11-30T13:00:00Z' },
      }),
    ).toMatchObject({ p_body: null, p_warning: null })
  })
  it('uses the same actor and object identity for edits, deletes, likes and withdrawals', () => {
    expect(interaction(like)).toMatchObject({ p_kind: 'like', p_event: '$demo', p_object: like.id })
    expect(interaction({ ...create, type: 'Undo', object: like })).toMatchObject({
      p_object: like.id,
      p_withdrawn: true,
    })
    expect(
      interaction({ ...create, type: 'Delete', object: { type: 'Tombstone', id: message.id } }),
    ).toMatchObject({ p_object: message.id, p_withdrawn: true })
    expect(() =>
      interaction({ ...create, object: { ...message, attributedTo: author + '2' } }),
    ).toThrow()
    expect(() =>
      interaction({ ...create, type: 'Undo', object: { ...like, actor: author + '2' } }),
    ).toThrow()
  })
})

describe('Mastodon boosts', () => {
  const boost = {
    type: 'Announce',
    id: author + '/statuses/20/activity',
    actor: author,
    object: post,
    to: [context + '#Public'],
    cc: [author + '/followers'],
  }
  it('counts a public boost against the canonical photo, including public CC addressing', () => {
    expect(interaction(boost)).toMatchObject({
      p_event: '$demo',
      p_actor: author,
      p_object: boost.id,
      p_kind: 'repost',
      p_withdrawn: false,
    })
    expect(
      interaction({
        ...boost,
        object: { id: post },
        to: author + '/followers',
        cc: context + '#Public',
      })?.p_kind,
    ).toBe('repost')
    expect(interaction({ ...boost, object: message.id })).toBeNull()
    expect(interaction({ ...boost, to: author + '/followers' })).toBeNull()
    expect(interaction({ ...boost, to: undefined, cc: undefined })).toBeNull()
  })
  it('withdraws the specific boost only for the original actor', () => {
    const undo = { type: 'Undo', actor: author, id: boost.id + '/undo', object: boost }
    expect(interaction(undo)).toMatchObject({
      p_kind: 'repost',
      p_actor: author,
      p_object: boost.id,
      p_withdrawn: true,
    })
    expect(() => interaction({ ...undo, object: { ...boost, actor: author + '/other' } })).toThrow()
  })
})
