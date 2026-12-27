import { it, expect, vi } from 'vitest'
import { runPublicRead } from './public-read'
import { publicLookup } from '../../../../scripts/federation/posts'
import { context, origin, domain } from './protocol'

const input = { username: 'demo', eventId: '$abc', literal: true }
const sender = '@demo:' + domain
const actor = origin + '/ap/demo'
const row = { username: 'demo', room_id: '!public', kind: 'Person', enabled: true }
const state = [
  ['au.heard.group', { kind: 'profile', audience: 'everyone' }],
  ['m.room.join_rules', { join_rule: 'public' }],
  ['m.room.history_visibility', { history_visibility: 'world_readable' }],
].map(([type, content]) => ({ type, content, state_key: '', sender }))
const event = {
  event_id: '$abc',
  sender,
  type: 'au.heard.post',
  content: { body: 'Original' },
  origin_server_ts: 1000,
}
const edit = {
  event_id: '$edit',
  sender,
  type: 'au.heard.post',
  origin_server_ts: 2000,
  content: {
    'm.new_content': { body: 'See https://example.org/' },
    'm.relates_to': { rel_type: 'm.replace', event_id: '$abc' },
  },
}
function fixtures() {
  const callback = vi.fn(async () => Response.json({ registration: row }))
  const data = { alias: '!public', current: state, historical: state, event }
  const read = vi.fn(async (path: string) => {
    if (path.includes('/directory/')) return Response.json({ room_id: data.alias })
    if (path.endsWith('/state')) return Response.json(data.current)
    if (path.includes('/context/'))
      return Response.json({ state: data.historical, event: data.event })
    if (path.includes('/relations/')) return Response.json({ chunk: [edit] })
    throw Error('Unexpected Matrix read')
  })
  return {
    callback,
    read,
    data,
    load: (literal = true) => publicLookup({ ...input, literal }, callback, async () => read),
  }
}
it('renders edited public Notes on the worker and shares concurrent reads only', async () => {
  const { load, read, callback, data } = fixtures()
  const [a, b] = await Promise.all([load(), load()])
  expect(a).toEqual(b)
  expect(a).toMatchObject({
    id: actor + '/posts/$abc',
    type: 'Note',
    attributedTo: actor,
    to: [context + '#Public'],
    content: expect.stringContaining('href="https://example.org/"'),
  })
  expect(read).toHaveBeenCalledTimes(4)
  expect(callback).toHaveBeenCalledTimes(1)
  expect(await load(false)).toMatchObject({ id: actor + '/posts/%24abc' })
  data.current = []
  expect(await load()).toBeNull()
  expect(callback).toHaveBeenCalledTimes(3)
  expect(read).toHaveBeenCalledTimes(10)
})
it('rechecks aliases, historical visibility, redactions, sender and registration', async () => {
  const { load, read, data, callback } = fixtures()
  data.alias = '!different'
  expect(await load()).toBeNull()
  expect(read).toHaveBeenCalledTimes(2)
  data.alias = '!public'
  data.historical = []
  expect(await load()).toBeNull()
  data.historical = state
  data.event = { ...event, content: {} as typeof event.content }
  expect(await load()).toBeNull()
  data.event = { ...event, sender: '@wrong:' + domain }
  expect(await load()).toBeNull()
  callback.mockResolvedValueOnce(new Response(null, { status: 404 }))
  expect(await load()).toBeNull()
  callback.mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(load()).rejects.toThrow('unavailable')
  data.event = event
  expect(await load()).toMatchObject({ type: 'Note' })
})
it('does not accept unrelated callback Notes or worker input outside public profiles', async () => {
  const { callback, read } = fixtures()
  expect(
    await publicLookup(
      { ...input, username: 'herd.' + 'a'.repeat(32) },
      callback,
      async () => read,
    ),
  ).toBeNull()
  expect(await publicLookup({ ...input, eventId: '../abc' }, callback, async () => read)).toBeNull()
  expect(callback).not.toHaveBeenCalled()
  callback.mockResolvedValueOnce(
    Response.json(
      { type: 'Note', id: 'elsewhere' },
      { headers: { 'content-type': 'application/activity+json' } },
    ),
  )
  await expect(
    publicLookup({ ...input, username: 'coldprofile' }, callback, async () => read),
  ).rejects.toThrow('Unexpected public object')
  expect(read).not.toHaveBeenCalled()
})
it('delegates once before registration if the persistent session is unavailable', async () => {
  const callback = vi.fn(async () =>
    Response.json(
      { type: 'Note', id: actor + '/posts/$abc', attributedTo: actor, to: [context + '#Public'] },
      { headers: { 'content-type': 'application/activity+json' } },
    ),
  )
  expect(
    await publicLookup(input, callback, async () => {
      throw Error('unavailable')
    }),
  ).toMatchObject({ id: actor + '/posts/$abc' })
  expect(callback).toHaveBeenCalledExactlyOnceWith({ ...input, op: 'post', web: true })
})

it('checks alias, owner, visibility, publication cutoff and edits on delegated reads', async () => {
  const { read, data } = fixtures()
  const query = {
    op: 'read',
    kind: 'post',
    id: crypto.randomUUID(),
    username: 'demo',
    room: '!public',
    event: '$abc',
    since: 1000,
  }
  const load = () => runPublicRead(query, read)
  expect(await load()).toMatchObject({
    id: query.id,
    result: { body: 'See https://example.org/', author: sender },
  })
  expect((await runPublicRead({ ...query, since: 1001 }, read)).result).toBeNull()
  data.alias = '!other'
  expect((await load()).result).toBeNull()
  data.alias = '!public'
  data.historical = []
  expect((await load()).result).toBeNull()
  data.historical = state
  data.current = []
  expect((await load()).result).toBeNull()
  await expect(runPublicRead({ ...query, path: '/other' }, read)).rejects.toThrow()
  await expect(runPublicRead({ ...query, username: '../other' }, read)).rejects.toThrow()
})
it('uses the public display name on actor reads and skips optional profile reads for actions', async () => {
  const { read, data } = fixtures()
  const readAll = vi.fn(async (path: string) =>
    path.includes('/profile/') ? Response.json({ displayname: 'Public name' }) : read(path),
  )
  const query = { op: 'read', kind: 'identity', id: crypto.randomUUID(), username: 'demo' }
  expect(await runPublicRead(query, readAll)).toMatchObject({
    result: { actor: { room_id: '!public' } },
  })
  expect(readAll).toHaveBeenCalledTimes(2)
  expect(await runPublicRead({ ...query, kind: 'actor' }, readAll)).toMatchObject({
    result: { profile: { displayName: 'Public name' } },
  })
  data.current = []
  expect((await runPublicRead(query, readAll)).result).toBeNull()
})

import { runOutbound, postRevision, type VerifiedPost } from './outbound'
import { signedHeaders } from './transport'
import { generateKeyPairSync, createHash } from 'node:crypto'
import { publication } from './protocol'

const start = { op: 'outbound', id: crypto.randomUUID(), step: 'start' }
it('authenticates from Matrix only and rejects untrusted identity, room or path overrides', async () => {
  const { read } = fixtures()
  const session = vi.fn(async () => read)
  const deps = { identify: async () => null, session }
  const r = await runOutbound(start, deps)
  expect(r.result).toMatchObject({ user: null, actor: null })
  await expect(runOutbound({ ...start, user: sender }, deps)).rejects.toThrow()
  await expect(
    runOutbound({ ...start, post: { room: '!a/b', event: '$abc' } }, deps),
  ).rejects.toThrow()
  expect(session).not.toHaveBeenCalled()
  expect(
    (await runOutbound(start, { ...deps, identify: async () => sender })).result,
  ).toMatchObject({ user: sender, actor: { username: 'demo', room_id: '!public' } })
})
it('preserves the signed bytes and rechecks edits, privacy and follow cutoff immediately before delivery', async () => {
  const { read, data } = fixtures()
  const inbox = 'https://town.example/inbox'
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' })
    .toString()
  const send = vi.fn(async () => Buffer.alloc(0))
  const deps = { identify: async () => sender, session: async () => read, send }
  const prepared = await runOutbound({ ...start, post: { room: '!public', event: '$abc' } }, deps)
  const snapshot = (prepared.result as { post: VerifiedPost }).post
  expect(snapshot.matrixTs).toBe(1000)
  const activity = publication('Create', '$abc', '', { content: snapshot.body }, actor)
  const body = Buffer.from(JSON.stringify(activity))
  const headers = Object.fromEntries(signedHeaders(new URL(inbox), key, body, actor + '#main-key'))
  const job = {
    ...start,
    step: 'deliver',
    actor: { username: 'demo', room_id: '!public', kind: 'Person' },
    inbox,
    headers,
    activity,
    publication: { event: '$abc', since: 950, revision: postRevision(snapshot) },
  }
  expect((await runOutbound(JSON.parse(JSON.stringify(job)), deps)).result).toBe('accepted')
  expect(send).toHaveBeenCalledWith(inbox, activity, expect.any(Headers))
  const sent = send.mock.calls[0] as unknown as [string, object, Headers]
  expect(sent[2].get('digest')).toBe(
    'SHA-256=' + createHash('sha256').update(JSON.stringify(sent[1])).digest('base64'),
  )
  expect(
    (await runOutbound({ ...job, publication: { ...job.publication, since: 1001 } }, deps)).result,
  ).toBe('denied')
  expect(
    (
      await runOutbound(
        { ...job, publication: { ...job.publication, revision: '0'.repeat(64) } },
        deps,
      )
    ).result,
  ).toBe('denied')
  data.current = []
  expect((await runOutbound(job, deps)).result).toBe('denied')
  expect(send).toHaveBeenCalledTimes(1)
})
it('checks the public audience on queued reactions and permits withdrawal after closure', async () => {
  const { read, data } = fixtures()
  const send = vi.fn(async () => Buffer.alloc(0))
  const deps = { identify: async () => sender, session: async () => read, send }
  const headers = {
    host: 'town.example',
    date: 'date',
    accept: 'type',
    signature: 'signature',
    'content-type': 'type',
    digest: 'digest',
  }
  const job = {
    ...start,
    step: 'deliver',
    actor: { username: 'demo', room_id: '!public', kind: 'Person' },
    inbox: 'https://town.example/inbox',
    headers,
    activity: { type: 'Like', actor },
  }
  for (const type of ['Like', 'Announce', 'Create'])
    expect((await runOutbound({ ...job, activity: { type, actor } }, deps)).result).toBe('accepted')
  send.mockRejectedValueOnce(Error('timeout'))
  expect((await runOutbound(job, deps)).result).toBe('deferred')
  data.current = []
  expect((await runOutbound(job, deps)).result).toBe('denied')
  expect((await runOutbound({ ...job, activity: { type: 'Undo', actor } }, deps)).result).toBe(
    'accepted',
  )
  await expect(
    runOutbound({ ...job, activity: { type: 'Like', actor: 'other' } }, deps),
  ).rejects.toThrow('Wrong actor')
  expect(send).toHaveBeenCalledTimes(5)
})

it('overlaps fresh public Note checks with registration and discards stale or disabled rooms', async () => {
  const { load, callback, read, data } = fixtures()
  expect(await load()).toMatchObject({ type: 'Note' })
  read.mockClear()
  let release!: (r: Response) => void
  callback.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        release = resolve
      }),
  )
  const pending = load()
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4))
  release(new Response(null, { status: 404 }))
  expect(await pending).toBeNull()
  callback.mockResolvedValueOnce(Response.json({ registration: { ...row, room_id: '!moved' } }))
  expect(await load()).toBeNull()
  data.historical = []
  expect(await load()).toBeNull()
})
it('overlaps known-room reads with whoami without letting a hint select the user', async () => {
  const { read, data } = fixtures()
  const identify = vi.fn(async (): Promise<string | null> => sender)
  const deps = { identify, session: async () => read }
  await runOutbound(start, deps)
  read.mockClear()
  let release!: (user: string | null) => void
  identify.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const fast = { ...start, hint: 'demo' }
  const pending = runOutbound(fast, deps)
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  release(null)
  expect((await pending).result).toEqual({ user: null, actor: null, post: null })
  identify.mockResolvedValueOnce('@other:' + domain)
  expect((await runOutbound(fast, deps)).result).toMatchObject({
    user: '@other:' + domain,
    actor: null,
  })
  expect((await runOutbound(fast, deps)).result).toMatchObject({
    user: sender,
    actor: { room_id: '!public' },
  })
  data.current = []
  expect((await runOutbound(fast, deps)).result).toMatchObject({ user: sender, actor: null })
  expect(
    (await runOutbound({ ...fast, post: { room: '!public', event: '$abc' } }, deps)).result,
  ).toMatchObject({ user: sender, actor: null, post: null })
  expect(identify).toHaveBeenCalledTimes(6)
})
