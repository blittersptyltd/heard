import { generateKeyPairSync } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  inboxVerifier,
  lookupAccount,
  subscribe,
  receiveSubscription,
  runSubscriptions,
} from './subscriptions'
import { FederationHttpError, signedHeaders } from './transport'
import { context } from './protocol'
import { actorUrl } from './actors'

const keyRead = vi.fn()
const remote = 'https://second.example/ap/alice'
const local = actorUrl('charles')
const remoteKeys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})
const initial = {
  id: 'ffb35a84-61c2-4be7-b512-378784602899',
  reader: 'charles',
  handle: 'alice@second.example',
  actor: remote,
  inbox: remote + '/inbox',
  state: 'pending',
  due_at: '2026-01-01',
}
let row = { ...initial }
let copies: { subscription: string; activity_id: string }[] = []
const insert = vi.hoisted(() => vi.fn())
const persist = vi.hoisted(() => vi.fn())
const outbound = vi.hoisted(() => vi.fn())
const identity = {
  username: 'charles',
  enabled: true,
  kind: 'Person' as const,
  room_id: '!public',
  enabled_at: '2026-01-01',
  signing_key: 'fixture',
}
vi.mock('./actors', async (original) => ({
  ...(await original<typeof import('./actors')>()),
  discoverActor: async () => ({ actor: identity }),
}))
vi.mock('./store', () => ({
  registerActor: async () => identity,
  pilot: async () => identity,
  signingKey: async () => 'independent-local-key',
}))
vi.mock('./transport', async (original) => {
  const real = await original<typeof import('./transport')>()
  return {
    ...real,
    exchange: outbound,
    authenticate: (
      req: Request,
      bytes: Buffer,
      actor: string,
      key: string,
      _: unknown,
      local: string,
      reuse = false,
    ) =>
      real.authenticate(
        req,
        bytes,
        actor,
        key,
        async () => {
          keyRead()
          return Buffer.from(
            JSON.stringify({
              id: remote,
              inbox: remote + '/inbox',
              publicKey: {
                id: remote + '#main-key',
                owner: remote,
                publicKeyPem: remoteKeys.publicKey,
              },
            }),
          )
        },
        local,
        reuse,
      ),
  }
})
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      let match = true
      let patch = {}
      const q = {
        select: () => q,
        insert: (fields: object) => {
          insert(fields)
          return q
        },
        single: async () => {
          if (row.state !== 'closed') return { data: null, error: { code: '23505' } }
          row = { ...initial, ...insert.mock.lastCall![0] }
          return { data: { ...row }, error: null }
        },
        update: (p: object) => {
          patch = p
          return q
        },
        eq: (k: keyof typeof row, v: unknown) => {
          match = match && row[k] === v
          return q
        },
        in: (k: keyof typeof row, values: string[]) => {
          match = match && values.includes(row[k])
          return q
        },
        maybeSingle: () => q,
        throwOnError: async () => {
          if (match) Object.assign(row, patch)
          return { data: table === 'activitypub_remote_posts' ? copies : match ? row : null }
        },
      }
      return q
    },
    rpc: (name: string, args?: unknown) => ({
      throwOnError: async () =>
        name === 'activitypub_claim_subscriptions' ? { data: [row] } : persist(args),
    }),
  }),
}))
const published = '2026-01-01T12:00:00Z'
const publicTo = [context + '#Public']
const note = {
  id: remote + '/posts/%24hello',
  type: 'Note',
  attributedTo: remote,
  published,
  to: publicTo,
  content: '<p>Hello from the second server</p>',
  url: 'https://second.example/u/alice?post=%24hello',
}
async function send(type: string, object: object | string, valid = true, reader = 'charles') {
  const value = { type, actor: remote, id: remote + '/activities/1', to: publicTo, object }
  const bytes = Buffer.from(JSON.stringify(value)),
    url = new URL(actorUrl(reader) + '/inbox')
  const headers = signedHeaders(url, remoteKeys.privateKey, bytes, remote + '#main-key')
  if (!valid) headers.delete('signature')
  const req = new Request(url, { method: 'POST', headers, body: bytes })
  return receiveSubscription(value, reader, inboxVerifier(req, bytes, identity, actorUrl(reader)))
}
beforeEach(() => {
  row = { ...initial }
  copies = []
  vi.clearAllMocks()
  outbound.mockReset()
})
it('sends the Follow as this reader and accepts only a signed response for its exact ID', async () => {
  await runSubscriptions()
  const follow = outbound.mock.calls[0]![2]
  expect(follow).toMatchObject({ actor: local, type: 'Follow', object: remote })
  expect(row.state).toBe('requested')
  await expect(send('Accept', follow, false)).rejects.toThrow()
  expect(row.state).toBe('requested')
  expect(await send('Accept', follow)).toBe(true)
  expect(row.state).toBe('accepted')
  keyRead.mockClear()
  await send('Create', note)
  await send('Create', note)
  expect(keyRead).toHaveBeenCalledTimes(1)
  expect(persist).toHaveBeenLastCalledWith(
    expect.objectContaining({
      p_sub: row.id,
      p_body: 'Hello from the second server',
      p_href: note.url,
      p_activity: note.id,
      p_withdrawn: false,
    }),
  )
  await send('Delete', note.id)
  expect(keyRead).toHaveBeenCalledTimes(2)
  expect(persist).toHaveBeenLastCalledWith(
    expect.objectContaining({ p_activity: note.id, p_withdrawn: true, p_body: null }),
  )
})
it('keeps private posts and other readers out of this subscription', async () => {
  row.state = 'accepted'
  expect(await send('Create', { ...note, to: [local] })).toBe(false)
  expect(await send('Create', note, true, 'other')).toBe(false)
  expect(await send('Update', { ...note, to: [], updated: published })).toBe(true)
  expect(persist).toHaveBeenCalledTimes(1)
  expect(persist).toHaveBeenCalledWith(
    expect.objectContaining({ p_withdrawn: true, p_body: null, p_href: null }),
  )
})

it('withdraws a group-announced Note after a signed edit or deletion from its author', async () => {
  row = { ...initial, state: 'accepted', actor: 'https://second.example/ap/herd.example' }
  copies = [{ subscription: row.id, activity_id: row.actor + '/announces/1' }]
  await expect(send('Update', { ...note, content: 'updated' }, false)).rejects.toThrow()
  expect(persist).not.toHaveBeenCalled()
  expect(await send('Update', { ...note, content: 'updated' })).toBe(true)
  expect(persist).toHaveBeenLastCalledWith(
    expect.objectContaining({ p_activity: copies[0]!.activity_id, p_body: 'updated' }),
  )
  await send('Delete', note.id)
  expect(persist).toHaveBeenLastCalledWith(
    expect.objectContaining({ p_activity: copies[0]!.activity_id, p_withdrawn: true }),
  )
})
it('resolves a public boost to the original Note on a third server', async () => {
  row.state = 'accepted'
  const other = 'https://third.example/users/original'
  const id = other + '/statuses/1'
  outbound.mockResolvedValueOnce(
    Buffer.from(JSON.stringify({ ...note, id, attributedTo: other, url: id })),
  )
  expect(await send('Announce', id)).toBe(true)
  expect(persist).toHaveBeenLastCalledWith(
    expect.objectContaining({
      p_author: other,
      p_object: id,
      p_activity: remote + '/activities/1',
    }),
  )
})

function remoteProfile() {
  outbound
    .mockResolvedValueOnce(
      Buffer.from(
        JSON.stringify({
          subject: 'acct:alice@second.example',
          links: [{ rel: 'self', type: 'application/activity+json', href: remote }],
        }),
      ),
    )
    .mockResolvedValueOnce(
      Buffer.from(
        JSON.stringify({
          id: remote,
          type: 'Person',
          name: 'Alice',
          inbox: remote + '/inbox',
        }),
      ),
    )
}

it('looks up a public handle without signing as the reader, subscribing or disclosing an inbox', async () => {
  remoteProfile()
  const result = await lookupAccount('other', '@alice@SECOND.EXAMPLE')
  expect(result).toEqual({
    actor: remote,
    handle: initial.handle,
    name: 'Alice',
    subscription: null,
  })
  expect(outbound).toHaveBeenCalledTimes(2)
  for (const [, key, body] of outbound.mock.calls) {
    expect(key).toBeNull()
    expect(body).toBeUndefined()
  }
  expect(insert).not.toHaveBeenCalled()
})

it('dispatches once without waiting for cron and preserves a signed Accept during delivery', async () => {
  row.state = 'closed'
  remoteProfile()
  const job = await subscribe('charles', initial.handle, remote)
  expect(job?.contact.state).toBe('pending')
  expect(Date.parse(row.due_at)).toBeGreaterThan(Date.now())
  outbound.mockImplementationOnce(async (_inbox, _key, follow) => {
    expect(follow.type).toBe('Follow')
    expect(await send('Accept', follow)).toBe(true)
  })
  await job!.deliver!()
  expect(row.state).toBe('accepted')
  remoteProfile()
  const duplicate = await subscribe('charles', initial.handle, remote)
  expect(duplicate?.contact.state).toBe('accepted')
  expect(duplicate?.deliver).toBeUndefined()
})

it('leaves failed immediate delivery available for retry with the identical Follow ID', async () => {
  row.state = 'closed'
  remoteProfile()
  const job = await subscribe('charles', initial.handle, remote)
  outbound.mockRejectedValueOnce(new Error('timeout'))
  await expect(job!.deliver!()).rejects.toThrow('timeout')
  const follow = outbound.mock.lastCall![2]
  expect(row.state).toBe('pending')
  expect(row.due_at).toBeTruthy()
  await runSubscriptions()
  expect(outbound.mock.lastCall![2]).toEqual(follow)
  expect(row.state).toBe('requested')
  await send('Reject', follow)
  expect(row.state).toBe('closed')
})

it('refuses to follow a different actor if the address changes after lookup', async () => {
  remoteProfile()
  await expect(subscribe('charles', initial.handle, remote + '/other')).rejects.toThrow(
    'Account changed',
  )
  expect(insert).not.toHaveBeenCalled()
})

it('shows the WebFinger match on signed-fetch servers but requires a valid signed profile to follow', async () => {
  const finger = Buffer.from(
    JSON.stringify({
      subject: 'acct:' + initial.handle,
      links: [{ rel: 'self', type: 'application/activity+json', href: remote }],
    }),
  )
  outbound.mockResolvedValueOnce(finger).mockRejectedValueOnce(new FederationHttpError(401))
  const match = await lookupAccount('other', initial.handle)
  expect(match).toEqual({
    actor: remote,
    handle: initial.handle,
    name: 'alice',
    subscription: null,
  })
  outbound.mockResolvedValueOnce(finger).mockRejectedValueOnce(new FederationHttpError(401))
  await expect(subscribe('charles', initial.handle, match.actor)).rejects.toThrow('401')
  expect(outbound.mock.lastCall![1]).toBe('independent-local-key')
  expect(insert).not.toHaveBeenCalled()
})
