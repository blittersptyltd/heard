import { beforeEach, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { activity, undo, deliverRemoteActions, type Action } from './remote-actions'
import { discussion, mastodonReplies, replyPortrait } from './remote-thread'
import { publicAuthor } from './subscriptions'
import { actorUrl } from './actors'
import { context } from './protocol'
import { PUT, GET } from '@/app/api/activitypub/remote/route'

const { exchange, rpc, after, whoIs, from, visibleRoom } = vi.hoisted(() => ({
  exchange: vi.fn(),
  rpc: vi.fn(),
  after: vi.fn(),
  whoIs: vi.fn(),
  from: vi.fn(),
  visibleRoom: vi.fn(),
}))
vi.mock('next/server', () => ({ after }))
vi.mock('../matrix-auth', () => ({ whoIs }))
vi.mock('../supabase-admin', () => ({ createAdminClient: () => ({ from, rpc }) }))
vi.mock('./actors', async (original) => ({
  ...(await original<typeof import('./actors')>()),
  discoverActor: async () => ({ actor: { kind: 'Person' } }),
}))
vi.mock('./source', () => ({ visibleRoom }))
vi.mock('./store', () => ({
  federationEnabled: () => true,
  registerActor: async () => ({ enabled: true }),
  pilot: async () => ({ enabled: true }),
  signingKey: async () => 'key',
}))
vi.mock('./transport', async (original) => ({
  ...(await original<typeof import('./transport')>()),
  exchange,
}))

const author = 'https://town.example/users/river',
  object = author + '/statuses/123',
  inbox = author + '/inbox',
  local = actorUrl('alice')
const action: Action = {
  id: '4a5ccaee-f786-44ab-a1c6-179c21f0d33d',
  kind: 'like',
  author,
  object_id: object,
  publisher: 'alice',
  created_at: '2026-12-01T00:00:00Z',
  body: null,
  withdrawn: false,
}
const ref = {
  subscription: '696e016c-d348-4da3-ae51-2661a5c9ae59',
  activity: 'https://other.example/announce',
}
const request = {
  ...ref,
  request: '23e99e3f-6e2c-4182-bc01-91b16d98a4fe',
  kind: 'like',
  active: true,
}
function put(value: object) {
  return PUT({ json: async () => value } as NextRequest)
}
function result(data: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    single: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockReturnThis(),
    throwOnError: async () => ({ data }),
  }
}
const source = { object_id: object, author, activitypub_subscriptions: { actor: author, inbox } }
beforeEach(() => {
  vi.resetAllMocks()
  whoIs.mockResolvedValue('@alice:heardme.app')
  visibleRoom.mockResolvedValue(true)
  from.mockReturnValue(result(source))
  rpc.mockImplementation((name) => result(name === 'activitypub_remote_action' ? action.id : []))
})

it('targets the original public object and undoes the same activity without publishing a like', () => {
  const like = activity(action)
  expect(like).toMatchObject({ type: 'Like', actor: local, object, to: [author] })
  const boost = { ...action, kind: 'repost' as const }
  expect(activity(boost)).toMatchObject({
    type: 'Announce',
    actor: local,
    object,
    to: [context + '#Public'],
    cc: [local + '/followers', author],
  })
  for (const row of [action, boost])
    expect(undo({ ...row, withdrawn: true })).toMatchObject({
      type: 'Undo',
      actor: local,
      object: activity(row),
    })
})
it('publishes replies as escaped, addressable Notes and mentions the author', () => {
  const msg = activity({ ...action, kind: 'comment', body: '<hi> &\nhello' })
  expect(msg).toMatchObject({
    type: 'Create',
    cc: [author],
    object: {
      type: 'Note',
      attributedTo: local,
      id: local + '/responses/' + action.id,
      inReplyTo: object,
      content: '<p>&lt;hi&gt; &amp;<br>hello</p>',
      tag: [{ type: 'Mention', href: author }],
    },
  })
})
it('links public replies to remote posts the same way as original posts', () => {
  expect(activity({ ...action, kind: 'comment', body: 'See https://example.org/' })).toMatchObject({
    object: { content: '<p>See <a href="https://example.org/">https://example.org/</a></p>' },
  })
})
it('rejects unauthenticated, empty and unavailable interactions before sending', async () => {
  whoIs.mockResolvedValueOnce(null)
  expect((await put(request)).status).toBe(401)
  expect((await put({ ...request, kind: 'comment', body: '  ' })).status).toBe(400)
  const query = result(null)
  from.mockReturnValue(query)
  expect((await put(request)).status).toBe(404)
  for (const args of [
    ['activitypub_subscriptions.reader', 'alice'],
    ['activitypub_subscriptions.state', 'accepted'],
    ['withdrawn', false],
  ])
    expect(query.eq).toHaveBeenCalledWith(...args)
  expect(rpc).not.toHaveBeenCalled()
  expect(exchange).not.toHaveBeenCalled()
})
it('derives the recipient on the server even for a forwarded post', async () => {
  from.mockReturnValue(
    result({
      ...source,
      activitypub_subscriptions: {
        actor: 'https://other.example/a',
        inbox: 'https://other.example/inbox',
      },
    }),
  )
  exchange.mockResolvedValue(Buffer.from(JSON.stringify({ type: 'Person', id: author, inbox })))
  expect(
    (
      await put({
        ...request,
        kind: 'comment',
        body: ' Hello ',
        inbox: 'https://example.org/inbox',
        publisher: 'mallory',
      })
    ).status,
  ).toBe(202)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_remote_action',
    expect.objectContaining({
      p_reader: 'alice',
      p_inbox: inbox,
      p_body: 'Hello',
      p_request: request.request,
      p_activity: ref.activity,
    }),
  )
  expect(after).toHaveBeenCalledTimes(1)
})
it('will not amplify unlisted posts, and permits undo even if the original has gone offline', async () => {
  const note = {
    type: 'Note',
    id: object,
    attributedTo: author,
    content: 'Hi',
    published: action.created_at,
    cc: [context + '#Public'],
  }
  exchange.mockResolvedValue(Buffer.from(JSON.stringify(note)))
  expect((await put({ ...request, kind: 'repost' })).status).toBe(409)
  expect(rpc).not.toHaveBeenCalled()
  expect((await put({ ...request, kind: 'repost', active: false })).status).toBe(202)
  expect(exchange).toHaveBeenCalledTimes(1)
})
it('filters thread visibility, removes markup and avoids duplicate local replies', async () => {
  const entry = {
    uri: 'https://host.example/1',
    media_attachments: [
      { type: 'image', url: 'https://cdn.example/photo.jpg', description: 'Lookout' },
      { type: 'video', url: 'https://cdn.example/v.mp4' },
    ],
    account: {
      acct: 'river',
      display_name: 'River Green',
      url: 'https://town.example/@river',
      avatar_static: 'https://cdn.example/green.png',
    },
    in_reply_to_id: '123',
    created_at: action.created_at,
    content: '<p>hi</p>',
    sensitive: false,
    spoiler_text: '',
    visibility: 'public',
  }
  exchange.mockResolvedValue(
    Buffer.from(
      JSON.stringify({
        descendants: [
          entry,
          entry,
          { ...entry, uri: 'private', visibility: 'private' },
          { ...entry, uri: 'direct', visibility: 'direct' },
          { ...entry, uri: 'nested', in_reply_to_id: '456' },
          {
            ...entry,
            uri: 'https://host.example/3',
            visibility: 'unlisted',
            favourites_count: 5,
            content: 'In thread',
          },
          { ...entry, uri: local + '/responses/1' },
          {
            ...entry,
            uri: 'https://host.example/2',
            spoiler_text: 'Warning',
            account: {
              acct: 'sky@elsewhere.example',
              url: 'javascript:bad',
              avatar_static: 'http://insecure.example/a.png',
            },
          },
        ],
      }),
    ),
  )
  const replies = await mastodonReplies(object)
  expect(replies?.map((r) => r.body)).toEqual(['hi', 'In thread', 'Warning'])
  expect(replies?.[1]?.sourceLikes).toBe(5)
  expect(replies?.[0]).toMatchObject({
    name: 'River Green',
    handle: '@river@town.example',
    profile: 'https://town.example/@river',
  })
  expect(JSON.stringify(replies)).not.toContain('cdn.example')
  expect(await replyPortrait(object, replies![0]!.portrait!)).toBe('https://cdn.example/green.png')
  expect(await replyPortrait(object, 'https://other.example/icon')).toBeUndefined()
  expect(replies?.[0]?.photos).toEqual([{ key: expect.any(String), alt: 'Lookout' }])
  const key = replies![0]!.photos[0]!.key
  expect(await replyPortrait(object, key, true)).toBe('https://cdn.example/photo.jpg')
  expect(await replyPortrait(object, key)).toBeUndefined()
  expect(replies?.[2]).toMatchObject({
    photos: [],
    name: '@sky@elsewhere.example',
    profile: undefined,
    portrait: undefined,
  })
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(exchange).toHaveBeenCalledWith('https://town.example/api/v1/statuses/123/context', null)
})
it('loads Mastodon display names and portraits only for the exact actor', async () => {
  exchange.mockResolvedValueOnce(
    Buffer.from(
      JSON.stringify({
        uri: author,
        display_name: 'River Green',
        avatar_static: 'https://images.example/river.png',
      }),
    ),
  )
  expect(await publicAuthor(author)).toEqual({
    name: 'River Green',
    icon: 'https://images.example/river.png',
  })
  expect(exchange).toHaveBeenCalledWith(
    'https://town.example/api/v1/accounts/lookup?acct=river',
    null,
  )
  exchange
    .mockResolvedValueOnce(
      Buffer.from(
        JSON.stringify({
          uri: author + '2',
          display_name: 'Wrong',
          avatar_static: 'https://images.example/wrong.png',
        }),
      ),
    )
    .mockResolvedValueOnce(
      Buffer.from(JSON.stringify({ id: author, type: 'Person', inbox, name: 'Correct' })),
    )
  expect(await publicAuthor(author)).toEqual({ name: 'Correct', icon: undefined, nonPerson: false })
})
it('passes through Mastodon bot and group flags and ActivityPub actor types', async () => {
  for (const flags of [{ bot: true }, { bot: false, group: true }, { bot: false }]) {
    exchange.mockResolvedValueOnce(
      Buffer.from(JSON.stringify({ uri: author, display_name: 'River', ...flags })),
    )
    const result = await publicAuthor(author)
    expect(result.nonPerson).toBe(Boolean(flags.bot || flags.group))
    expect(result.accountType).toBe(flags.bot ? 'automated' : flags.group ? 'group' : undefined)
  }
  for (const type of ['Service', 'Application', 'Group', 'Organization']) {
    exchange
      .mockRejectedValueOnce(Error())
      .mockResolvedValueOnce(
        Buffer.from(JSON.stringify({ type, id: author, inbox, name: 'River' })),
      )
    expect(await publicAuthor(author)).toMatchObject({
      nonPerson: true,
      accountType:
        type === 'Group' ? 'group' : type === 'Organization' ? 'organisation' : 'automated',
    })
  }
})
it('only looks up the stored post author for a profile', async () => {
  exchange.mockResolvedValue(
    Buffer.from(JSON.stringify({ type: 'Person', id: author, inbox, name: 'River' })),
  )
  const nextUrl = new URL(
    'https://heardme.app/api/activitypub/remote?' +
      new URLSearchParams({ ...ref, profile: 'https://example.com' }),
  )
  const response = await GET({ nextUrl } as NextRequest)
  expect(await response.json()).toEqual({ name: 'River', avatar: null, nonPerson: false })
  expect(exchange).toHaveBeenCalledWith(author, null, undefined, undefined)
})
it('retries failed deliveries with a stable ID and skips delivery after profile closure', async () => {
  const job = {
    id: '1',
    action_id: action.id,
    due_at: '2026-12-24T00:00:00Z',
    attempted: false,
    inbox,
  }
  rpc.mockReturnValue(result([job]))
  const delivery = result(job)
  from.mockImplementation((table) =>
    table === 'activitypub_remote_actions'
      ? result({ ...action, activitypub_remote_posts: { withdrawn: false } })
      : delivery,
  )
  exchange.mockRejectedValueOnce(Error('timeout')).mockResolvedValue(Buffer.from(''))
  expect(await deliverRemoteActions(action.id)).toEqual({ attempted: 1, failed: 1 })
  expect(delivery.update).not.toHaveBeenCalledWith({ due_at: null })
  expect(await deliverRemoteActions()).toEqual({ attempted: 1, failed: 0 })
  expect(delivery.update).toHaveBeenCalledWith({ due_at: null })
  visibleRoom.mockResolvedValue(false)
  await deliverRemoteActions()
  expect(exchange).toHaveBeenCalledTimes(2)
  for (const call of exchange.mock.calls)
    expect(call).toEqual([inbox, 'key', activity(action), local])
})

it('checks post access before looking up a reply portrait and shares cold context lookups', async () => {
  const nextUrl = new URL('https://heardme.app/api/activitypub/remote')
  const key = 'a'.repeat(64)
  nextUrl.search = new URLSearchParams({ ...ref, portrait: key }).toString()
  const read = () => GET({ nextUrl } as NextRequest)
  whoIs.mockResolvedValueOnce(null)
  expect((await read()).status).toBe(401)
  from.mockReturnValueOnce(result(null))
  expect((await read()).status).toBe(404)
  expect(exchange).not.toHaveBeenCalled()
  from.mockReturnValue(result({ ...source, object_id: author + '/statuses/999' }))
  exchange.mockResolvedValue(Buffer.from('{"descendants":[]}'))
  const responses = await Promise.all([read(), read()])
  expect(responses.map((r) => r.status)).toEqual([404, 404])
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(exchange).toHaveBeenCalledWith('https://town.example/api/v1/statuses/999/context', null)
})

it('looks up counts in unsigned batches and drops unrelated and nonpublic summaries', async () => {
  const { replyCounts } = await import('./reply-counts')
  const summary = {
    id: '123',
    uri: object,
    visibility: 'public',
    replies_count: 6,
    favourites_count: 26,
    reblogs_count: 6,
  }
  exchange.mockResolvedValueOnce(
    Buffer.from(
      JSON.stringify([
        summary,
        { ...summary, id: '1234', uri: object + '4', visibility: 'private' },
        { ...summary, id: '1235', uri: 'wrong' },
      ]),
    ),
  )
  const objects = [object, object, object + '4', object + '5']
  expect(await replyCounts(objects)).toEqual({ [object]: { comments: 6, likes: 26, reposts: 6 } })
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(exchange).toHaveBeenCalledWith(
    'https://town.example/api/v1/statuses?id%5B%5D=123&id%5B%5D=1234&id%5B%5D=1235',
    null,
  )
  expect(await replyCounts([object])).toEqual({ [object]: { comments: 6, likes: 26, reposts: 6 } })
  expect(exchange).toHaveBeenCalledTimes(1)
})

it('confirms the public reply and delivers to its author, independently of the post', async () => {
  const writer = 'https://elsewhere.example/users/sky'
  const uri = writer + '/statuses/555'
  const item = {
    uri,
    account: { acct: 'sky@elsewhere.example' },
    in_reply_to_id: '123',
    created_at: action.created_at,
    content: 'text',
    sensitive: false,
    spoiler_text: '',
    visibility: 'public',
  }
  const payload = { ...request, kind: 'reply-like', reply: uri, inbox: 'https://bad.example/inbox' }
  const ctx = Buffer.from(JSON.stringify({ descendants: [item] }))
  const note = {
    id: uri,
    type: 'Note',
    attributedTo: writer,
    inReplyTo: object,
    to: [context + '#Public'],
    content: 'text',
    published: action.created_at,
  }
  exchange.mockResolvedValueOnce(ctx)
  expect((await put({ ...payload, reply: uri + '6' })).status).toBe(409)
  exchange
    .mockResolvedValueOnce(ctx)
    .mockResolvedValueOnce(Buffer.from(JSON.stringify({ ...note, inReplyTo: 'wrong' })))
  expect((await put(payload)).status).toBe(409)
  expect(rpc).not.toHaveBeenCalled()
  exchange
    .mockResolvedValueOnce(ctx)
    .mockResolvedValueOnce(Buffer.from(JSON.stringify(note)))
    .mockResolvedValueOnce(
      Buffer.from(JSON.stringify({ id: writer, type: 'Person', inbox: writer + '/inbox' })),
    )
  expect((await put(payload)).status).toBe(202)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_reply_like',
    expect.objectContaining({
      p_reply: uri,
      p_parent: object,
      p_author: writer,
      p_inbox: writer + '/inbox',
    }),
  )
  expect(rpc).toHaveBeenCalledWith('activitypub_remote_counts', {
    p_reader: 'alice',
    p_objects: [uri],
  })
  exchange.mockClear()
  expect((await put({ ...payload, active: false })).status).toBe(202)
  expect(exchange).not.toHaveBeenCalled()
})

it('publishes only processed image links, supports an empty caption and rejects invalid files', async () => {
  const sharp = (await import('sharp')).default
  const png = await sharp({ create: { width: 10, height: 12, channels: 3, background: 'red' } })
    .png()
    .toBuffer()
  const send = (bytes: Buffer) => {
    const form = new FormData()
    form.set('payload', JSON.stringify({ ...request, kind: 'comment', body: '' }))
    form.append('photos', new Blob([new Uint8Array(bytes)]), 'secret-name.png')
    return PUT({
      headers: new Headers({ 'content-type': 'multipart/form-data' }),
      formData: async () => form,
    } as NextRequest)
  }
  expect((await put({ ...request, kind: 'comment', body: ' ' })).status).toBe(400)
  expect((await send(Buffer.from('not image data'))).status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
  expect((await send(png)).status).toBe(202)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_photo_reply',
    expect.objectContaining({ p_body: '', p_photos: [expect.any(String)] }),
  )
  const image = await sharp(Buffer.from(rpc.mock.calls[0]![1].p_photos[0], 'base64')).metadata()
  expect(image.format).toBe('webp')
  const message = activity({ ...action, kind: 'comment', body: '', photo_count: 1 })
  expect(message.object).toMatchObject({
    attachment: [
      {
        type: 'Document',
        mediaType: 'image/webp',
        url: expect.stringContaining(
          '/api/activitypub/reply-image?publisher=alice&id=' + action.id + '&index=0',
        ),
      },
    ],
  })
})

it('only serves stored reply photos for a visible profile and active parent', async () => {
  const { GET: photo } = await import('@/app/api/activitypub/reply-image/route')
  const req = {
    nextUrl: new URL(
      'https://heardme.app/api/activitypub/reply-image?publisher=alice&index=0&id=' + action.id,
    ),
  } as NextRequest
  visibleRoom.mockResolvedValueOnce(false)
  expect((await photo(req)).status).toBe(404)
  expect(from).not.toHaveBeenCalled()
  const gone = result(null)
  from.mockReturnValueOnce(gone)
  expect((await photo(req)).status).toBe(404)
  expect(gone.eq).toHaveBeenCalledWith('activitypub_remote_posts.withdrawn', false)
  const bytes = result({ image: '\\x52494646' })
  from
    .mockReturnValueOnce(result({ ...action, kind: 'comment', body: '', photo_count: 1 }))
    .mockReturnValueOnce(bytes)
  const response = await photo(req)
  expect(response.headers.get('Content-Type')).toBe('image/webp')
  expect(await response.text()).toBe('RIFF')
  expect(bytes.eq).toHaveBeenCalledWith('action_id', action.id)
  expect(bytes.eq).toHaveBeenCalledWith('position', 0)
})
it('uses the Heard author for a visible local reply without contacting a remote server', async () => {
  const reply = actorUrl('bob') + '/responses/' + action.id
  from
    .mockReturnValueOnce(result(source))
    .mockReturnValueOnce(
      result([{ id: action.id, publisher: 'bob', body: 'Hi', created_at: action.created_at }]),
    )
  const response = await put({ ...request, kind: 'reply-like', reply })
  expect(response.status).toBe(202)
  expect(exchange).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_reply_like',
    expect.objectContaining({ p_reply: reply, p_author: actorUrl('bob'), p_inbox: null }),
  )
})

it('checks visible direct replies separately and keeps origin counts on transient errors', async () => {
  const { replyCounts } = await import('./reply-counts')
  const uri = object + '9'
  exchange
    .mockResolvedValueOnce(
      Buffer.from(
        JSON.stringify([
          {
            id: '1239',
            uri,
            visibility: 'public',
            replies_count: 8,
            favourites_count: -1,
            reblogs_count: 1.5,
          },
        ]),
      ),
    )
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Buffer.from(JSON.stringify({ descendants: [] })))
  expect(await replyCounts([uri], true)).toEqual({ [uri]: { comments: 8 } })
  expect(await replyCounts([uri], true)).toEqual({ [uri]: { comments: 8, visible: 0 } })
  expect(await replyCounts([uri])).toEqual({ [uri]: { comments: 8, visible: 0 } })
  expect(exchange).toHaveBeenCalledTimes(3)
})

const accountId = '117690839025873343'
const statusId = '117840514823929530'
const numericAuthor = 'https://town.example/ap/users/' + accountId
const numericObject = numericAuthor + '/statuses/' + statusId
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value))

it('resolves numeric actors using the exact account id and returns the username separately', async () => {
  const url = 'https://town.example/@river'
  exchange.mockResolvedValueOnce(
    bytes({
      id: accountId,
      uri: numericAuthor,
      username: 'river',
      display_name: 'River Green',
      url,
    }),
  )
  expect(await publicAuthor(numericAuthor)).toMatchObject({
    name: 'River Green',
    username: 'river',
    profile: url,
  })
  expect(exchange).toHaveBeenCalledWith('https://town.example/api/v1/accounts/' + accountId, null)
})

it.each([
  { id: '1', uri: numericAuthor },
  { id: accountId, uri: author },
])('ignores inconsistent REST account metadata %o', async (other) => {
  exchange
    .mockResolvedValueOnce(bytes({ ...other, username: 'wrong', display_name: 'Wrong' }))
    .mockResolvedValueOnce(
      bytes({ id: numericAuthor, type: 'Person', inbox, preferredUsername: 'river' }),
    )
  expect(await publicAuthor(numericAuthor)).toMatchObject({ name: 'river', username: 'river' })
})

it('loads only direct public discussion on numeric URLs and counts Heard replies once', async () => {
  const { replyCounts } = await import('./reply-counts')
  const entry = {
    uri: 'https://town.example/users/sky/statuses/789',
    account: { acct: 'sky' },
    in_reply_to_id: statusId,
    created_at: action.created_at,
    content: '<p>Hello!</p>',
    sensitive: false,
    spoiler_text: '',
    visibility: 'public',
  }
  const replies = bytes({
    descendants: [
      entry,
      { ...entry, uri: local + '/responses/1' },
      { ...entry, uri: 'other', in_reply_to_id: accountId },
    ],
  })
  exchange
    .mockResolvedValueOnce(
      bytes([
        {
          id: statusId,
          uri: numericObject,
          visibility: 'public',
          replies_count: 2,
          reblogs_count: 3,
          favourites_count: 5,
        },
      ]),
    )
    .mockResolvedValue(replies)
  expect(await replyCounts([numericObject], true)).toEqual({
    [numericObject]: { comments: 2, visible: 1, reposts: 3, likes: 5 },
  })
  from.mockReturnValue(
    result([{ id: '1', publisher: 'alice', body: 'From Heard', created_at: action.created_at }]),
  )
  const thread = await discussion(numericObject, 'alice')
  expect(thread.partial).toBe(false)
  expect(thread.comments.map((c) => c.body)).toEqual(['From Heard', 'Hello!'])
  expect(exchange).toHaveBeenLastCalledWith(
    'https://town.example/api/v1/statuses/' + statusId + '/context',
    null,
  )
})

it('rejects malformed numeric actor paths without requesting unrelated discussions', async () => {
  const { replyCounts } = await import('./reply-counts')
  const invalid = [
    'https://town.example/ap/users/river/statuses/123',
    numericObject + '/extra',
    numericObject + '?x=1',
  ]
  expect(await replyCounts(invalid)).toEqual({})
  for (const id of invalid) expect(await mastodonReplies(id)).toBeNull()
  expect(exchange).not.toHaveBeenCalled()
})

it('authorises each live engagement read and counts only the resolved original', async () => {
  const nextUrl = new URL('https://heard.example/api/activitypub/remote')
  nextUrl.search = new URLSearchParams({
    ...ref,
    engagement: '1',
    object: 'https://bad.example/post',
  }).toString()
  const req = { nextUrl } as NextRequest
  from.mockReturnValueOnce(result(null))
  expect((await GET(req)).status).toBe(404)
  expect(rpc).not.toHaveBeenCalled()
  rpc.mockImplementation(() => result([{ object_id: object, likes: 3 }]))
  expect(await (await GET(req)).json()).toEqual({ engagement: { object_id: object, likes: 3 } })
  expect(rpc).toHaveBeenCalledWith('activitypub_remote_counts', {
    p_reader: 'alice',
    p_objects: [object],
  })
  expect(exchange).not.toHaveBeenCalled()
})

it('uses public Mastodon cards from the counts batch and keeps the image server-side', async () => {
  const { replyCounts, previewImage } = await import('./reply-counts')
  const url = 'https://www.verysane.ai/p/do-doomers-yearn-for-mass-casualty-events'
  const image = 'https://files.mastodon.social/previews/story.jpg'
  const card = {
    type: 'link',
    url,
    image,
    title: 'A story',
    provider_name: 'Newsletter',
    author_name: 'An Author',
    html: '<iframe src="https://tracker.example"></iframe>',
  }
  const base = {
    visibility: 'public',
    replies_count: 2,
    sensitive: false,
    spoiler_text: '',
    reblog: null,
    card,
  }
  const rows = [
    base,
    { ...base, sensitive: true },
    { ...base, spoiler_text: 'Warning' },
    { ...base, card: { ...card, url: 'javascript:alert(1)' } },
    { ...base, card: { ...card, image: 'file:///tmp/preview' } },
    { ...base, card: { ...card, type: 'rich' } },
  ].map((row, i) => ({ ...row, id: String(710 + i), uri: author + '/statuses/' + (710 + i) }))
  exchange.mockResolvedValueOnce(Buffer.from(JSON.stringify(rows)))
  const summaries = await replyCounts(rows.map((r) => r.uri))
  const first = rows[0]!.uri
  expect(summaries[first]?.preview).toEqual({
    url,
    title: 'A story',
    description: 'By An Author',
    provider: 'Newsletter',
    hasImage: true,
  })
  expect(JSON.stringify(summaries)).not.toContain(image)
  for (const i of [1, 2, 3, 5]) expect(summaries[rows[i]!.uri]).toEqual({ comments: 2 })
  expect(summaries[rows[4]!.uri]?.preview?.hasImage).toBe(false)
  expect(await previewImage(first, 'Edited without link')).toBeUndefined()
  expect(await previewImage(first, 'A quote. ' + url)).toBe(image)
  expect(exchange).toHaveBeenCalledTimes(1)
})

it('overlaps forwarded repost lookups and still checks the original author on each attempt', async () => {
  from.mockReturnValue(
    result({
      ...source,
      activitypub_subscriptions: {
        actor: 'https://other.example/u',
        inbox: 'https://other.example/inbox',
      },
    }),
  )
  const starts: string[] = []
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  let attributedTo = author
  exchange.mockImplementation(async (url: string) => {
    starts.push(url)
    await ready
    return Buffer.from(
      JSON.stringify(
        url === author
          ? { type: 'Person', id: author, inbox }
          : {
              type: 'Note',
              id: object,
              attributedTo,
              content: 'Hi',
              to: [context + '#Public'],
              published: action.created_at,
            },
      ),
    )
  })
  const pending = put({ ...request, kind: 'repost' })
  try {
    await vi.waitFor(() => expect(starts).toEqual([author, object]))
    expect(rpc).not.toHaveBeenCalled()
  } finally {
    release()
  }
  expect((await pending).status).toBe(202)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_remote_action',
    expect.objectContaining({ p_inbox: inbox }),
  )
  rpc.mockClear()
  attributedTo = 'https://other.example/u'
  expect((await put({ ...request, kind: 'repost' })).status).toBe(409)
  expect(exchange).toHaveBeenCalledTimes(4)
  expect(rpc).not.toHaveBeenCalled()
})

it('links nested Mastodon statuses by instance ID and rechecks the canonical parent before enqueueing', async () => {
  const writer = 'https://elsewhere.example/users/sky'
  const first = author + '/statuses/124',
    child = writer + '/statuses/50'
  const entry = {
    account: { acct: 'sky@elsewhere.example' },
    created_at: action.created_at,
    content: 'nested',
    sensitive: false,
    spoiler_text: '',
    visibility: 'public',
  }
  const ctx = Buffer.from(
    JSON.stringify({
      descendants: [
        { ...entry, id: '126', uri: child, in_reply_to_id: '125' },
        { ...entry, id: '125', uri: first, in_reply_to_id: '123' },
        { ...entry, id: '130', uri: 'hidden', in_reply_to_id: '125', visibility: 'private' },
        { ...entry, id: '131', uri: 'orphan', in_reply_to_id: '130' },
      ],
    }),
  )
  exchange.mockResolvedValueOnce(ctx)
  expect((await mastodonReplies(object))?.map((r) => [r.id, r.parentId])).toEqual([
    [first, undefined],
    [child, first],
  ])
  const msg = {
    id: child,
    type: 'Note',
    attributedTo: writer,
    inReplyTo: first,
    to: [context + '#Public'],
    content: 'text',
    published: action.created_at,
  }
  const payload = {
    ...request,
    kind: 'comment',
    body: 'Answer',
    reply: child,
    inbox: 'https://bad.example/inbox',
  }
  exchange
    .mockResolvedValueOnce(ctx)
    .mockResolvedValueOnce(Buffer.from(JSON.stringify({ ...msg, inReplyTo: object })))
  expect((await put(payload)).status).toBe(409)
  expect(rpc).not.toHaveBeenCalled()
  exchange
    .mockResolvedValueOnce(ctx)
    .mockResolvedValueOnce(Buffer.from(JSON.stringify(msg)))
    .mockResolvedValueOnce(
      Buffer.from(JSON.stringify({ id: writer, type: 'Person', inbox: writer + '/inbox' })),
    )
  expect((await put(payload)).status).toBe(202)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_thread_reply',
    expect.objectContaining({
      p_root: object,
      p_reply: child,
      p_author: writer,
      p_reply_inbox: writer + '/inbox',
      p_inbox: inbox,
    }),
  )
  expect(
    activity({ ...action, kind: 'comment', body: 'Answer', reply_to: child, reply_actor: writer }),
  ).toMatchObject({ object: { inReplyTo: child, tag: [{ type: 'Mention', href: writer }] } })
})
