import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { generateKeyPairSync } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { GET as readObject } from '@/app/ap/[username]/posts/[eventId]/route'
import { POST } from '@/app/ap/[username]/[[...resource]]/route'
import { GET } from '@/app/api/activitypub/discussion/[eventId]/route'
import { actor, username, context, objectId, owner } from './protocol'
import { matrixGet, preparePublicSession } from '../public-profile'
import { authenticate, signedHeaders } from './transport'

const remote = 'https://example.org/users/test'
const identity = {
  username,
  room_id: '!photo',
  kind: 'Person',
  enabled: true,
  enabled_at: '2020-01-01',
}
const post = {
  event_id: '$post',
  type: 'au.heard.post',
  sender: owner,
  content: { body: 'Example' },
  origin_server_ts: Date.now(),
}
const state = [
  ['au.heard.group', { kind: 'profile', audience: 'everyone' }],
  ['m.room.join_rules', { join_rule: 'public' }],
  ['m.room.history_visibility', { history_visibility: 'world_readable' }],
].map(([type, content]) => ({ type, content, sender: owner, state_key: '' }))
// Fixed service costs on a fake clock make extra serial calls visible without
// benchmarking the test runner or relying on a remote server.
const write = vi.fn()
let followed = false
const delay = async (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
let accountMs = 50
let writeMs = 50
const account = vi.fn(async (): Promise<typeof identity | null> => {
  await delay(accountMs)
  return identity
})
vi.mock('./post-registration', () => ({ postRegistration: () => account() }))
vi.mock('./store', () => ({
  federationEnabled: () => true,
  registerActor: () => account(),
  registerDiscoveredActor: () => account(),
  pilot: () => account(),
  actorForPost: () => account(),
  signingKey: async () => 'test',
}))
vi.mock('../public-profile', async (original) => ({
  ...(await original<typeof import('../public-profile')>()),
  matrixGet: vi.fn(),
  preparePublicSession: vi.fn(),
}))
vi.mock('./transport', async (original) => ({
  ...(await original<typeof import('./transport')>()),
  authenticate: vi.fn(),
}))
vi.mock('../supabase-admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        maybeSingle: () => q,
        upsert: () => q,
        throwOnError: async () => {
          await delay(writeMs)
          return {
            data:
              table === 'activitypub_subscriptions' && followed
                ? { id: 'sub', state: 'accepted' }
                : null,
          }
        },
        then: (done: (result: unknown) => void) => delay(50).then(() => done({ count: 1 })),
      }
      return q
    },
    rpc: (name: string, args: unknown) => {
      write(name, args)
      return {
        throwOnError: () => delay(50),
        then: (done: (result: unknown) => void) =>
          delay(writeMs).then(() => done({ data: { reposts: 1, likes: 0, replies: [] } })),
      }
    },
  }),
}))
it('checks the live alias and policy together before reading a registered profile Note', async () => {
  vi.useFakeTimers()
  try {
    vi.clearAllMocks()
    const service = { ...identity, kind: 'Service' }
    account.mockImplementation(async () => {
      await delay(accountMs)
      return service
    })
    const paths: string[] = []
    let room = identity.room_id
    let visible = true
    vi.mocked(matrixGet).mockImplementation(async (path) => {
      paths.push(path)
      await delay(150)
      if (path.includes('/directory/')) return Response.json({ room_id: room })
      if (path.endsWith('/state')) return Response.json(visible ? state : [])
      if (path.includes('/context/')) return Response.json({ state, event: post })
      if (path.includes('/relations/')) return Response.json({ chunk: [] })
      throw Error('Unexpected read')
    })
    const start = Date.now()
    const read = () =>
      readObject(new Request(objectId('$post')), {
        params: Promise.resolve({ username, eventId: '$post' }),
      })
    const run = async () => {
      paths.length = 0
      const task = read()
      await vi.runAllTimersAsync()
      return task
    }
    const response = await run()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      id: objectId('$post'),
      content: '<p>Example</p>',
    })
    expect(paths).toHaveLength(4)
    expect(Date.now() - start).toBeLessThanOrEqual(350)
    expect(preparePublicSession).toHaveBeenCalledBefore(account)
    expect(account).toHaveBeenCalledTimes(1)
    room = '!moved'
    expect((await run()).status).toBe(404)
    expect(paths).toHaveLength(2)
    expect(paths.join(' ')).not.toMatch(/context|relations/)
    room = identity.room_id
    visible = false
    expect((await run()).status).toBe(404)
    expect(paths).toHaveLength(2)
    expect(paths.join(' ')).not.toMatch(/context|relations/)
    account.mockResolvedValueOnce({ ...service, enabled: false })
    expect((await run()).status).toBe(404)
    expect(paths).toHaveLength(0)
    account.mockRejectedValueOnce(Error('Registration unavailable'))
    const unavailable = await run()
    expect(unavailable.status).toBe(503)
    expect(unavailable.headers.get('retry-after')).toBe('1')
    expect(paths).toHaveLength(0)
    // A new actor can still register after a successful public read.
    visible = true
    account.mockClear().mockResolvedValueOnce(null)
    expect((await run()).status).toBe(200)
    expect(paths).toHaveLength(4)
    expect(account).toHaveBeenCalledTimes(2)
  } finally {
    account.mockReset()
    vi.useRealTimers()
  }
})
it('bounds database and Matrix round trips and verifies each delivery once', async () => {
  vi.useFakeTimers()
  try {
    vi.mocked(matrixGet).mockImplementation(async (path) => {
      await delay(150)
      return Response.json(
        path.endsWith('/state')
          ? state
          : path.includes('/context/')
            ? { event: post, state }
            : path.includes('/event/')
              ? post
              : { chunk: [] },
      )
    })
    vi.mocked(authenticate).mockImplementation(async () => {
      await delay(900)
      return remote + '/inbox'
    })
    const boost = {
      type: 'Announce',
      actor: remote,
      object: objectId('$post'),
      id: remote + '/statuses/2/activity',
      to: [context + '#Public'],
    }
    const undo = { type: 'Undo', actor: remote, id: boost.id + '/undo', object: boost }
    for (const [name, value, follow, budget] of [
      ['boost', boost, false, 1200],
      ['undo', undo, false, 1000],
      ['followed undo', undo, true, 1000],
      ['followed ID-only undo', { ...undo, object: boost.id }, true, 1150],
      ['discussion', null, false, 350],
    ] as const) {
      followed = follow
      vi.clearAllMocks()
      const start = Date.now()
      const pending = value
        ? POST(new Request(actor + '/inbox', { method: 'POST', body: JSON.stringify(value) }), {
            params: Promise.resolve({ username, resource: ['inbox'] }),
          })
        : GET(new Request('https://heardme.app/api/activitypub/discussion/%24post'), {
            params: Promise.resolve({ eventId: '$post' }),
          })
      await vi.runAllTimersAsync()
      const res = await pending
      expect(res.status, name).toBe(value ? 202 : 200)
      expect(account, name).toHaveBeenCalledTimes(1)
      expect(authenticate, name).toHaveBeenCalledTimes(value ? 1 : 0)
      expect(Date.now() - start, name).toBeLessThanOrEqual(budget)
      if (!value) expect(await res.json()).toMatchObject({ reposts: 2 })
      else {
        expect(write, name).toHaveBeenCalledWith(
          'activitypub_interact',
          expect.objectContaining({
            p_object: boost.id,
            p_kind: 'repost',
            p_withdrawn: value.type === 'Undo',
          }),
        )
        expect(
          write.mock.calls.some(([rpc]) => rpc === 'activitypub_remote_event'),
          name,
        ).toBe(name === 'followed ID-only undo')
      }
    }
  } finally {
    vi.useRealTimers()
  }
})

function discussionActions(remote: string) {
  const like = { type: 'Like', id: remote + '/likes/1', actor: remote, object: objectId('$post') }
  const boost = {
    ...like,
    type: 'Announce',
    id: remote + '/statuses/2/activity',
    to: [context + '#Public'],
  }
  const reply = {
    ...boost,
    type: 'Create',
    id: remote + '/statuses/3/activity',
    object: {
      type: 'Note',
      attributedTo: remote,
      id: remote + '/statuses/3',
      published: new Date().toISOString(),
      inReplyTo: like.object,
      to: boost.to,
      content: '<p>Example</p>',
    },
  }
  const undo = (object: typeof like) => ({
    type: 'Undo',
    actor: remote,
    id: object.id + '/undo',
    object,
  })
  return [like, boost, reply, undo(boost), undo(like)] as const
}

// The old fixture deliberately prices a full key lookup at 900ms. Exercise
// that long tail as well as a faster lookup and a reused public key. Real
// request parsing, signatures and visibility checks, simulated network only.
it('measures every signed interaction with fresh and reused keys', async () => {
  const real = await vi.importActual<typeof import('./transport')>('./transport')
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { format: 'pem', type: 'spki' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
  const keyId = remote + '#main-key'
  const inbox = new URL(actor + '/inbox')
  const actions = discussionActions(remote)
  let lookupMs = 0
  const lookup = vi.fn(async () => {
    await delay(lookupMs)
    return Buffer.from(
      JSON.stringify({
        id: remote,
        inbox: remote + '/inbox',
        publicKey: { id: keyId, owner: remote, publicKeyPem: pair.publicKey },
      }),
    )
  })
  vi.mocked(authenticate).mockImplementation((...args) => {
    args[4] = lookup
    return real.authenticate(...args)
  })
  let hidden = ''
  vi.mocked(matrixGet).mockImplementation(async (path) => {
    await delay(150)
    if (path.endsWith('/state')) return Response.json(hidden === 'current' ? [] : state)
    if (path.includes('/context/'))
      return Response.json({
        state: hidden === 'historical' ? [] : state,
        event: hidden === 'redacted' ? { ...post, content: {} } : post,
      })
    return Response.json({ chunk: [] })
  })
  followed = false
  vi.useFakeTimers()
  async function deliver(value: object) {
    const bytes = Buffer.from(JSON.stringify(value))
    const headers = signedHeaders(inbox, pair.privateKey, bytes, keyId)
    const start = Date.now()
    const pending = POST(new Request(inbox, { method: 'POST', body: bytes, headers }), {
      params: Promise.resolve({ username, resource: ['inbox'] }),
    })
    await vi.runAllTimersAsync()
    expect((await pending).status).toBe(202)
    return Date.now() - start
  }
  try {
    for (const cost of [900, 350, 0]) {
      lookupMs = cost
      const durations = []
      for (const action of actions) {
        if (cost) vi.advanceTimersByTime(121_000)
        vi.clearAllMocks()
        durations.push(await deliver(action))
        expect(lookup).toHaveBeenCalledTimes(cost ? 1 : 0)
        expect(preparePublicSession).toHaveBeenCalledTimes(cost && action.type !== 'Undo' ? 1 : 0)
        if (cost && action.type !== 'Undo') {
          expect(preparePublicSession).toHaveBeenCalledBefore(lookup)
          expect(lookup).toHaveBeenCalledBefore(vi.mocked(matrixGet))
        }
        expect(write).toHaveBeenCalledTimes(1)
        expect(matrixGet).toHaveBeenCalledTimes(action.type === 'Undo' ? 0 : 3)
      }
      expect(durations).toEqual([300, 300, 300, 100, 100].map((ms) => ms + cost))
    }
    for (hidden of ['current', 'historical', 'redacted']) {
      write.mockClear()
      await deliver(actions[0])
      expect(write).not.toHaveBeenCalled()
    }
  } finally {
    vi.useRealTimers()
  }
})

// Opt-in, real clock. One loopback HTTP server keeps the production POST handler
// alive for the entire run. No external requests, credentials or writes.
// Timed stages below are replay inputs, not live service measurements.
it.runIf(process.env.HEARD_WORKER_BENCH === '1')(
  'replays signed bursts on a persistent inbox',
  async () => {
    const transport = await vi.importActual<typeof import('./transport')>('./transport')
    const pair = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { format: 'pem', type: 'spki' },
      privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    })
    const inbox = new URL(actor + '/inbox')
    const server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk)
        const incoming = new Request(new URL(req.url!, inbox), {
          method: req.method,
          headers: req.headers as Record<string, string>,
          body: Buffer.concat(chunks),
        })
        const result = await POST(incoming, {
          params: Promise.resolve({ username, resource: ['inbox'] }),
        })
        res.writeHead(result.status).end()
      } catch {
        res.writeHead(500).end()
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw Error('missing loopback port')
      const deliver = async (value: object, sender: string) => {
        const bytes = Buffer.from(JSON.stringify(value))
        const headers = signedHeaders(inbox, pair.privateKey, bytes, sender + '#main-key')
        const start = performance.now()
        const status = await new Promise<number | undefined>((resolve, reject) => {
          const req = request(
            {
              hostname: '127.0.0.1',
              port: address.port,
              path: inbox.pathname,
              method: 'POST',
              headers: Object.fromEntries(headers),
              signal: AbortSignal.timeout(5000),
            },
            (res) => {
              res
                .on('error', reject)
                .on('end', () => resolve(res.statusCode))
                .resume()
            },
          )
          req.on('error', reject).end(bytes)
        })
        expect(status).toBe(202)
        return Math.round(performance.now() - start)
      }
      // First evaluate the last live warm visibility and write costs. Then
      // vary geography explicitly. Cross-region writes are two serial calls
      // for a new interaction, one for a withdrawal. Never skip policy checks.
      followed = false
      for (const [label, accountCost, writeCost, visibilityMs, freshPerAction] of [
        ['Sydney replay', 114, 25.5, 373, false],
        ['Near Matrix scenario', 100, 100, 20, false],
        ['Near Matrix, different senders', 100, 100, 20, true],
      ] as const) {
        accountMs = accountCost
        writeMs = writeCost
        vi.mocked(matrixGet).mockImplementation(async (path) => {
          await delay(visibilityMs)
          return Response.json(
            path.endsWith('/state')
              ? state
              : path.includes('/context/')
                ? { state, event: post }
                : { chunk: [] },
          )
        })
        // 442 and 544 were observed on first deliveries. 900 is a stress case.
        for (const keyMs of freshPerAction ? [544] : [442, 544, 900]) {
          const base = remote + '/' + accountCost + '/' + keyMs
          const lookup = vi.fn(async (sender: string) => {
            await delay(keyMs)
            return Buffer.from(
              JSON.stringify({
                id: sender,
                inbox: sender + '/inbox',
                publicKey: {
                  id: sender + '#main-key',
                  owner: sender,
                  publicKeyPem: pair.publicKey,
                },
              }),
            )
          })
          vi.mocked(authenticate).mockImplementation((...args) => {
            args[4] = lookup
            return transport.authenticate(...args)
          })
          vi.clearAllMocks()
          const durations = []
          for (const [index, action] of discussionActions(base).entries()) {
            const sender = freshPerAction ? base + '/' + index : base
            const value = freshPerAction ? discussionActions(sender)[index] : action
            durations.push(await deliver(value, sender))
          }
          expect(authenticate).toHaveBeenCalledTimes(5)
          expect(lookup).toHaveBeenCalledTimes(freshPerAction ? 5 : 1)
          expect(matrixGet).toHaveBeenCalledTimes(9)
          expect(
            write.mock.calls.map(([name, args]) => [name, args.p_kind, args.p_withdrawn]),
          ).toEqual([
            ['activitypub_interact', 'like', false],
            ['activitypub_interact', 'repost', false],
            ['activitypub_interact', 'reply', false],
            ['activitypub_interact', 'repost', true],
            ['activitypub_interact', 'like', true],
          ])
          console.log('Worker replay ms', label, keyMs, JSON.stringify(durations))
        }
      }
    } finally {
      accountMs = writeMs = 50
      server.close()
      server.closeAllConnections()
    }
  },
  60000,
)

vi.mock('@/lib/server/automation', () => ({ visiblePosts: async (posts: unknown[]) => posts }))
