import { generateKeyPairSync } from 'node:crypto'
import { it, vi, expect, afterEach } from 'vitest'
import { workerCheck } from './worker-check'
import { checkPilot } from './pilot-check'
import { signedHeaders } from './transport'
import { requestPilotCheck } from '../public-profile'
import { objectId, origin } from './protocol'

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { format: 'pem', type: 'spki' },
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
})
vi.mock('./store', () => ({ signingKey: async () => keys.privateKey }))
vi.mock('../public-profile', async (original) => ({
  ...(await original<typeof import('../public-profile')>()),
  requestPilotCheck: vi.fn(),
}))
const send = vi.mocked(requestPilotCheck)
const owner = '@braddown:heardme.app'
const local = origin + '/ap/braddown'
const sender = 'https://social.example/users/person'
const p = {
  room_id: '!room',
  enabled: true,
  kind: 'Person' as const,
  username: 'braddown',
  enabled_at: '2020',
  signing_key: 'encrypted',
}
const like = {
  type: 'Like',
  actor: sender,
  id: sender + '/likes/1',
  object: objectId('$post', local),
}
const state = [
  ['au.heard.group', { kind: 'profile', audience: 'everyone' }],
  ['m.room.join_rules', { join_rule: 'public' }],
  ['m.room.history_visibility', { history_visibility: 'world_readable' }],
].map(([type, content]) => ({ type, content, sender: owner, state_key: '' }))
const actor = vi.fn(async () =>
  Buffer.from(
    JSON.stringify({
      id: sender,
      inbox: sender + '/inbox',
      publicKey: { owner: sender, id: sender + '#key', publicKeyPem: keys.publicKey },
    }),
  ),
)
function delivery(activity: object = like) {
  const body = Buffer.from(JSON.stringify(activity))
  const url = new URL(local + '/inbox')
  const headers = signedHeaders(url, keys.privateKey, body, sender + '#key')
  headers.set('authorization', 'Bearer client')
  headers.set('cookie', 'client-session')
  const req = new Request(url, { method: 'POST', headers, body })
  return { req, body }
}
afterEach(() => {
  send.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
it('scopes the pilot, preserves the signed bytes and rechecks visibility for every action', async () => {
  const { req, body } = delivery()
  expect(await checkPilot(req, body, p, sender, '$post')).toBeUndefined()
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  expect(await checkPilot(req, body, { ...p, username: 'other' }, sender, '$post')).toBeUndefined()
  expect(send).not.toHaveBeenCalled()
  let visible = true
  const read = vi.fn(async (path: string) =>
    Response.json(
      path.endsWith('/state')
        ? visible
          ? state
          : []
        : path.includes('/context/')
          ? {
              state,
              event: {
                event_id: '$post',
                sender: owner,
                type: 'au.heard.post',
                content: { body: 'Example' },
                origin_server_ts: Date.now(),
              },
            }
          : { chunk: [] },
    ),
  )
  send.mockImplementation(async (raw) =>
    Response.json(await workerCheck(JSON.parse(raw), read, actor)),
  )
  expect(await checkPilot(req, body, p, sender, '$post')).toBe(true)
  expect(send).toHaveBeenCalledWith(expect.any(String), false)
  const raw = send.mock.calls[0]![0]
  for (const secret of ['PRIVATE KEY', 'client-session', 'Bearer client', 'encrypted'])
    expect(raw).not.toContain(secret)
  const input = JSON.parse(raw)
  expect(input.lookup.host).toBe('social.example')
  expect(input.lookup.signature).toContain(local + '#main-key')
  visible = false
  expect(await checkPilot(req, body, p, sender, '$post')).toBe(false)
  const undo = delivery({ type: 'Undo', actor: sender, id: sender + '/undo/1', object: like })
  expect(await checkPilot(undo.req, undo.body, p, sender, null)).toBe(true)
  expect(actor).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(6)
  await expect(workerCheck({ ...input, event: '$other' }, read, actor)).rejects.toThrow(
    'Mismatched',
  )
  input.headers.digest = 'invalid'
  await expect(workerCheck(input, read, actor)).rejects.toThrow('digest')
  expect(read).toHaveBeenCalledTimes(6)
})
it('never treats a failed check as permission and rejects bad signatures', async () => {
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  const { req, body } = delivery()
  send
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ id: crypto.randomUUID(), visible: true, verifyMs: 1, matrixMs: 2 }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
  for (let i = 0; i < 2; i++)
    expect(await checkPilot(req, body, p, sender, '$post')).toBeUndefined()
  await expect(checkPilot(req, body, p, sender, '$post')).rejects.toThrow('Invalid signed delivery')
})

it('verifies five direct deliveries with a prefetched key and fresh checks, even for repeated events', async () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => {})
  const { processDirect } = await import('./direct')
  const { warmActor } = await import('./transport')
  const who = 'https://social.example/users/direct'
  const keyDoc = vi.fn(async () =>
    Buffer.from(
      JSON.stringify({
        id: who,
        inbox: who + '/inbox',
        publicKey: { owner: who, id: who + '#key', publicKeyPem: keys.publicKey },
      }),
    ),
  )
  await warmActor(local, who, new Headers(), keyDoc)
  const lookup = vi.fn(keyDoc)
  lookup.mockClear()
  const post = objectId('$post', local)
  const reaction = { ...like, id: who + '/like', actor: who }
  const boost = {
    ...reaction,
    type: 'Announce',
    id: who + '/boost',
    published: new Date(Date.now() - 36_000).toISOString(),
    to: 'https://www.w3.org/ns/activitystreams#Public',
  }
  const reply = {
    ...reaction,
    type: 'Create',
    id: who + '/create',
    object: {
      id: who + '/note',
      type: 'Note',
      inReplyTo: post,
      attributedTo: who,
      content: 'Test',
      to: boost.to,
      published: new Date().toISOString(),
    },
  }
  const undo = (object: object, id: string) => ({
    ...reaction,
    type: 'Undo',
    id: who + '/' + id,
    object,
  })
  let visible = true
  const read = vi.fn(async (path: string) =>
    Response.json(
      path.endsWith('/state')
        ? visible
          ? state
          : []
        : path.includes('/context/')
          ? {
              state,
              event: {
                event_id: '$post',
                type: 'au.heard.post',
                sender: owner,
                origin_server_ts: Date.now(),
                content: { body: 'Hello' },
              },
            }
          : { chunk: [] },
    ),
  )
  const forward = vi.fn<(room?: string) => Promise<number>>().mockResolvedValue(202)
  const sendDirect = async (item: object, bad = false) => {
    const body = Buffer.from(JSON.stringify(item))
    const url = new URL(local + '/inbox')
    const headers = signedHeaders(url, keys.privateKey, body, who + '#key')
    if (bad)
      headers.set(
        'signature',
        headers.get('signature')!.replace(/signature="[^"]+"/, 'signature="AAAA"'),
      )
    return processDirect(new Request(url, { method: 'POST', headers }), body, {
      lookup,
      session: async () => ({ room: '!direct', read }),
      forward,
    })
  }
  for (const item of [reaction, boost, reply, undo(boost, 'undoBoost'), undo(reaction, 'undoLike')])
    expect(await sendDirect(item)).toBe(202)
  const timings = () =>
    log.mock.calls
      .filter(([label]) => label === 'Railway inbox')
      .map(([, data]) => JSON.parse(data))
  const samples = timings()
  expect(samples).toHaveLength(5)
  for (const sample of samples) expect(sample.signedDateAgeMs).toEqual(expect.any(Number))
  expect(samples[1].publishedToDateMs).toBeGreaterThanOrEqual(35_000)
  expect(samples[2].publishedToDateMs).toEqual(expect.any(Number))
  for (const i of [0, 3, 4]) expect(samples[i]).not.toHaveProperty('publishedToDateMs')
  expect(JSON.stringify(samples)).not.toContain(who)
  expect(lookup).not.toHaveBeenCalled()
  expect(read).toHaveBeenCalledTimes(9)
  expect(forward.mock.calls).toEqual(Array(5).fill(['!direct']))
  visible = false
  expect(await sendDirect(reaction)).toBe(202)
  expect(forward).toHaveBeenCalledTimes(5)
  await expect(sendDirect(reaction, true)).rejects.toThrow('Invalid signature')
  expect(timings()).toHaveLength(5)
  expect(lookup).toHaveBeenCalledTimes(1)
  expect(forward).toHaveBeenCalledTimes(5)
  visible = true
  forward.mockResolvedValueOnce(503)
  expect(await sendDirect(reaction)).toBe(503)
  expect(forward).toHaveBeenCalledTimes(6)
  for (const item of [
    { type: 'Follow' },
    { ...reaction, object: objectId('$other') },
    { ...reaction, type: 'Undo', object: who + '/like' },
  ]) {
    expect(await sendDirect(item)).toBe(202)
    expect(forward).toHaveBeenLastCalledWith()
  }
})
it('does not accept a mismatched owner from a background key lookup', async () => {
  const { warmActor } = await import('./transport')
  await expect(warmActor(local, sender + '2', new Headers(), actor)).rejects.toThrow('Wrong actor')
})
