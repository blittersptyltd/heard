import { beforeEach, expect, it, vi } from 'vitest'
import { recentPosts, runHistory } from './history'
import { actorUrl } from './actors'
import { context } from './protocol'
import { timelineContent } from './timeline'
import { FederationHttpError } from './transport'

const exchange = vi.hoisted(() => vi.fn())
vi.mock('./transport', async (original) => ({
  ...(await original<typeof import('./transport')>()),
  exchange,
}))
vi.mock('./store', () => ({
  pilot: async () => ({ enabled: true }),
  signingKey: async () => 'local-key',
}))
const actor = 'https://town.example/users/river'
const user = { id: '99', uri: actor }
const now = '2026-01-01T00:00:00Z'
const encode = (v: unknown) => Buffer.from(JSON.stringify(v))
const post = (id: number) => ({
  account: user,
  id: String(id),
  uri: actor + '/statuses/' + id,
  url: 'https://town.example/@river/' + id,
  created_at: now,
  content: '<p>Hello</p><p>River</p>',
  visibility: 'public',
  sensitive: false,
  spoiler_text: '',
  media_attachments: [
    { type: 'image', url: 'https://images.example/post.jpg', description: 'Fixture' },
  ],
  in_reply_to_id: null,
  reblog: null,
})
const key = vi.fn(async () => 'local-key')
const write = vi.hoisted(() => vi.fn())
const update = vi.hoisted(() => vi.fn())
const job = { id: 'one', reader: 'alex', actor, history_due_at: now, history_attempts: 0 }
let claim = true
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    from: () => {
      let patch: object | undefined
      const query = {
        select: () => query,
        eq: () => query,
        lte: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: () => query,
        update: (fields: object) => {
          patch = fields
          update(fields)
          return query
        },
        throwOnError: async () => ({ data: patch ? (claim ? { id: job.id } : null) : [job] }),
      }
      return query
    },
    rpc: (name: string, args: object) => ({ throwOnError: async () => write(name, args) }),
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  exchange.mockReset()
  claim = true
})

it('paginates past replies, repeats, boosts and non-public or mismatched statuses and stops at 20', async () => {
  exchange
    .mockResolvedValueOnce(encode(user))
    .mockResolvedValueOnce(
      encode([
        { ...post(30), in_reply_to_id: '1' },
        { ...post(29), visibility: 'unlisted' },
        { ...post(28), reblog: {} },
        { ...post(27), account: { ...user, uri: 'https://other.example/users/river' } },
        { ...post(26), visibility: 'private' },
        { ...post(25), uri: 'https://other.example/users/river/statuses/25' },
        post(24),
        post(24),
        post(23),
      ]),
    )
    .mockResolvedValueOnce(encode(Array.from({ length: 20 }, (_, i) => post(22 - i))))
  const items = await recentPosts(actor, 'alex', key)
  expect(items.map((p) => p.id)).toEqual(Array.from({ length: 20 }, (_, i) => post(24 - i).uri))
  expect(exchange.mock.calls[2]![0]).toContain('max_id=23')
  expect(key).not.toHaveBeenCalled()
  expect(timelineContent(items[0]!)).toMatchObject({
    body: 'Hello\n\nRiver',
    photos: [{ alt: 'Fixture' }],
  })
})

it('reads only directly attributed public Creates from a signed same-origin outbox', async () => {
  const id = 'https://town.example/ap/river'
  const outbox = id + '/outbox'
  const note = {
    type: 'Note',
    attributedTo: id,
    id: id + '/posts/123',
    to: [context + '#Public'],
    published: now,
    content: '<p>secret</p>',
    summary: 'Warning',
  }
  const create = { type: 'Create', actor: id, object: note }
  exchange
    .mockResolvedValueOnce(encode({ id, outbox }))
    .mockResolvedValueOnce(encode({ first: outbox + '?page=first' }))
    .mockResolvedValueOnce(
      encode({
        orderedItems: [
          create,
          { ...create, type: 'Announce' },
          {
            ...create,
            object: { ...note, id: id + '/posts/2', to: [], cc: [context + '#Public'] },
          },
          { ...create, object: { ...note, id: id + '/posts/3', attributedTo: actor } },
          { ...create, object: { ...note, id: id + '/posts/4', inReplyTo: 'x' } },
        ],
        next: outbox + '?page=first',
      }),
    )
  const posts = await recentPosts(id, 'alex', key)
  expect(posts).toHaveLength(1)
  expect(timelineContent(posts[0]!)).toMatchObject({ body: 'Warning', photos: [] })
  expect(exchange).toHaveBeenLastCalledWith(
    outbox + '?page=first',
    'local-key',
    undefined,
    actorUrl('alex'),
  )
})

it('rejects a cross-origin outbox page before signing its request', async () => {
  const id = 'https://town.example/ap/river'
  exchange
    .mockResolvedValueOnce(encode({ id, outbox: id + '/outbox' }))
    .mockResolvedValueOnce(encode({ first: 'https://elsewhere.example/outbox' }))
  await expect(recentPosts(id, 'alex', key)).rejects.toThrow('Invalid outbox')
  expect(exchange).toHaveBeenCalledTimes(2)
})

it('writes with the same activity IDs as live posts and clears only a successful lease', async () => {
  exchange
    .mockResolvedValueOnce(encode(user))
    .mockResolvedValueOnce(encode([{ ...post(1), sensitive: true }]))
    .mockResolvedValueOnce(encode([]))
  expect(await runHistory()).toEqual({ attempted: 1, failed: 0 })
  expect(write).toHaveBeenCalledWith(
    'activitypub_remote_event',
    expect.objectContaining({
      p_sub: job.id,
      p_activity: post(1).uri,
      p_object: post(1).uri,
      p_author: actor,
      p_photos: [],
      p_body: 'Sensitive content',
    }),
  )
  expect(update).toHaveBeenLastCalledWith({ history_due_at: null })
})

it('does not read or write for a lost lease, and retries a failed request later', async () => {
  claim = false
  await runHistory()
  expect(exchange).not.toHaveBeenCalled()
  claim = true
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  exchange.mockRejectedValueOnce(new FederationHttpError(503))
  expect((await runHistory()).failed).toBe(1)
  expect(write).not.toHaveBeenCalled()
  expect(update).toHaveBeenLastCalledWith({
    history_due_at: expect.any(String),
    history_attempts: 1,
  })
  warn.mockRestore()
})

it('imports original posts by numeric Mastodon actor id without treating the id as a username', async () => {
  const id = '117690839025873343',
    uri = 'https://town.example/ap/users/' + id
  const status = { ...post(10), account: { id, uri }, uri: uri + '/statuses/10' }
  exchange
    .mockResolvedValueOnce(encode({ id, uri }))
    .mockResolvedValueOnce(
      encode([
        status,
        { ...status, id: '11', uri: uri + '/statuses/11', account: { id: '42', uri } },
      ]),
    )
    .mockResolvedValueOnce(encode([]))
  const items = await recentPosts(uri, 'alex', key)
  expect(items.map((item) => item.id)).toEqual([status.uri])
  expect(exchange.mock.calls[0]![0]).toBe('https://town.example/api/v1/accounts/' + id)
  expect(exchange.mock.calls[1]![0]).toContain('/accounts/' + id + '/statuses?')
  expect(key).not.toHaveBeenCalled()
})

it('retains safe article destinations from named or abbreviated anchors without expanding mentions', async () => {
  const { publicText } = await import('./timeline')
  const link = 'https://article.example/news/long?x=1&amp;y=2'
  expect(
    publicText(
      '<p>See <a href="' + link + '"><span class="ellipsis">article.example/news…</span></a></p>',
    ),
  ).toBe('See https://article.example/news/long?x=1&y=2')
  expect(
    publicText(
      '<a href="https://article.example/news">Guide</a> by <a class="mention" href="https://town.example/river">@river</a> <a rel="tag" href="https://town.example/tags/Walk">#Walk</a>',
    ),
  ).toBe('Guide https://article.example/news by @river #Walk')
  expect(
    publicText(
      '<a href="javascript:alert(1)">No</a> <a href="https://me:pass@example.org">credentials</a>',
    ),
  ).toBe('No credentials')
})
