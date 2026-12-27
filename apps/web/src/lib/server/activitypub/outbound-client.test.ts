import { afterEach, expect, it, vi } from 'vitest'
import { createPublicKey, generateKeyPairSync } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { actorUrl, type ActorRoom } from './actors'
import { domain, publication } from './protocol'
import { startOutbound, dispatchOutbound } from './outbound-client'
import { runOutbound } from './outbound'
const { check, who, read, send } = vi.hoisted(() => ({
  check: vi.fn(),
  who: vi.fn(),
  read: vi.fn(),
  send: vi.fn(),
}))
vi.mock('../matrix-auth', () => ({ whoIs: who }))
vi.mock('../public-profile', async (original) => ({
  ...(await original<typeof import('../public-profile')>()),
  matrixGet: read,
  requestPilotCheck: check,
}))
vi.mock('./transport', async (original) => ({
  ...(await original<typeof import('./transport')>()),
  sendSigned: send,
}))
const request = { headers: new Headers({ authorization: 'Bearer test-only' }) } as NextRequest
const user = '@demo:' + domain
const actor: ActorRoom = { username: 'demo', kind: 'Person', room_id: '!room' }
const inbox = 'https://example.com/inbox'
const message = { id: 'id', actor: actorUrl('demo'), type: 'Like', object: 'https://example.com/p' }
const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString()
function setup(hosted = true) {
  vi.stubEnv('HEARD_LOCAL_ONLY', hosted ? undefined : '0')
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  vi.stubEnv('VERCEL_ENV', 'production')
  who.mockResolvedValue(user)
  const state = [
    ['au.heard.group', { kind: 'profile', audience: 'everyone' }],
    ['m.room.join_rules', { join_rule: 'public' }],
    ['m.room.history_visibility', { history_visibility: 'world_readable' }],
  ].map(([type, content]) => ({ type, content, state_key: '', sender: user }))
  read.mockImplementation(async (path: string) => {
    if (path.includes('/directory/')) return Response.json({ room_id: '!room' })
    if (path.includes('/context/'))
      return Response.json({
        state,
        event: {
          sender: user,
          event_id: '$test',
          type: 'au.heard.post',
          content: { body: 'Test' },
          origin_server_ts: 1000,
        },
      })
    if (path.includes('/relations/')) return Response.json({ chunk: [] })
    return Response.json(state)
  })
  check.mockImplementation(async (body: string) =>
    Response.json(
      await runOutbound(JSON.parse(body), { identify: who, session: async () => read, send }),
    ),
  )
}
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})
it.each([true, false])(
  'runs both phases with hosted=%s without disclosing the user session to the target',
  async (hosted) => {
    setup(hosted)
    expect(await startOutbound(request)).toEqual({ actor, user, post: null })
    expect(await dispatchOutbound(actor, inbox, key, message)).toBe('accepted')
    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0][2].has('authorization')).toBe(false)
    expect(check).toHaveBeenCalledTimes(hosted ? 2 : 0)
    if (hosted) {
      expect(check.mock.calls[0][2]).toBe('Bearer test-only')
      expect(check.mock.calls[1][2]).toBeUndefined()
      expect(check.mock.calls[1][0]).not.toContain('PRIVATE KEY')
    }
  },
)
it('does not replay a lost write or treat a mismatched receipt as acknowledgement', async () => {
  setup()
  check.mockRejectedValueOnce(Error('timeout'))
  await expect(dispatchOutbound(actor, inbox, key, message)).rejects.toThrow()
  expect(check).toHaveBeenCalledOnce()
  check.mockResolvedValueOnce(Response.json({ id: 'different', result: 'accepted' }))
  await expect(dispatchOutbound(actor, inbox, key, message)).rejects.toThrow('Mismatched')
  expect(check).toHaveBeenCalledTimes(2)
})
it('keeps an explicit authentication denial final and respects the rollback switch', async () => {
  setup()
  who.mockResolvedValueOnce(null)
  expect(await startOutbound(request)).toEqual({ user: null, post: null, actor: null })
  vi.stubEnv('HEARD_OUTBOUND_WORKER', '0')
  expect(await startOutbound(request)).toBeUndefined()
  expect(await dispatchOutbound(actor, inbox, key, message)).toBeUndefined()
  expect(check).toHaveBeenCalledOnce()
})

const peer = 'https://town.example/ap/other/inbox'
const optIn = () => vi.stubEnv('HEARD_DIRECT_PEERS', 'one.example, TOWN.example')
for (const hosted of [true, false]) {
  it.each(['post', 'like', 'reply', 'repost'])(
    'sends a single signed direct %s with hosted=' + hosted,
    async (kind) => {
      setup(hosted)
      optIn()
      const snapshot =
        kind === 'post'
          ? (await startOutbound(request, { room: '!room', event: '$test' }))?.post
          : null
      if (kind === 'post') expect(snapshot?.body).toBe('Test')
      const value = snapshot
        ? publication('Create', snapshot.eventId, '', { content: snapshot.body }, message.actor)
        : kind === 'reply'
          ? { ...message, type: 'Create', object: { inReplyTo: message.object, content: 'Reply' } }
          : kind === 'repost'
            ? { ...message, type: 'Announce' }
            : message
      expect(
        await dispatchOutbound(
          actor,
          peer,
          key,
          value,
          snapshot ? { snapshot, since: 500 } : undefined,
        ),
      ).toBe('accepted')
      expect(send).toHaveBeenCalledOnce()
      expect(send).toHaveBeenCalledWith(peer, value, expect.any(Headers))
      const headers: Headers = send.mock.calls[0][2]
      expect(headers.get('x-heard-route')).toBe('direct-v1')
      expect(headers.get('host')).toBe('town.example')
      expect(headers.get('signature')).toContain(message.actor + '#main-key')
      expect(headers.has('authorization')).toBe(false)
      // Verify the wire bytes using a second server's origin and the
      // normal inbound verifier, without making a real HTTP request.
      vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'town.example')
      vi.resetModules()
      const receiver = await vi.importActual<typeof import('./transport')>('./transport')
      const bytes = Buffer.from(JSON.stringify(send.mock.calls[0][1]))
      const senderInbox = message.actor + '/inbox'
      const lookup = async () =>
        Buffer.from(
          JSON.stringify({
            id: message.actor,
            inbox: senderInbox,
            publicKey: {
              id: message.actor + '#main-key',
              owner: message.actor,
              publicKeyPem: createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString(),
            },
          }),
        )
      const verify = (body: Buffer) =>
        receiver.authenticate(
          new Request(peer, { method: 'POST', headers }),
          body,
          message.actor,
          '',
          lookup,
          'https://town.example/ap/other',
        )
      expect(await verify(bytes)).toBe(senderInbox)
      await expect(verify(Buffer.from('{}'))).rejects.toThrow('digest')
      if (hosted) {
        const [body, , auth] = check.mock.calls.at(-1)!
        const command = JSON.parse(body)
        expect(command.step).toBe('verify')
        expect(command.activity).toEqual({ actor: message.actor, type: value.type })
        expect(command).not.toHaveProperty('inbox')
        expect(command).not.toHaveProperty('headers')
        expect(auth).toBeUndefined()
      } else expect(check).not.toHaveBeenCalled()
    },
  )
}
it('keeps Mastodon, other domains, noncanonical paths and disabled peers on normal delivery', async () => {
  setup()
  vi.stubEnv('HEARD_DIRECT_PEERS', '')
  await dispatchOutbound(actor, peer, key, message)
  optIn()
  for (const url of [
    'https://mastodon.social/users/other/inbox',
    'https://sub.town.example/ap/other/inbox',
    'https://town.example/users/other/inbox',
    peer + '?q=1',
    'https://town.example/ap/herd.' + '1'.repeat(32) + '/inbox',
  ]) {
    await dispatchOutbound(actor, url, key, message)
  }
  expect(send).toHaveBeenCalledTimes(6)
  for (const [, , headers] of send.mock.calls) expect(headers.has('x-heard-route')).toBe(false)
  for (const [body] of check.mock.calls) expect(JSON.parse(body).step).toBe('deliver')
})
it('fails closed on a changed post, a closed profile or an unexpected verification receipt', async () => {
  setup()
  optIn()
  const snapshot = (await startOutbound(request, { room: '!room', event: '$test' }))!.post!
  const post = { ...message, type: 'Create' }
  expect(
    await dispatchOutbound(actor, peer, key, post, {
      snapshot: { ...snapshot, body: 'Changed' },
      since: 0,
    }),
  ).toBe('denied')
  expect(await dispatchOutbound(actor, peer, key, post, { snapshot, since: 1001 })).toBe('denied')
  read.mockResolvedValueOnce(Response.json([]))
  expect(await dispatchOutbound(actor, peer, key, message)).toBe('denied')
  check.mockImplementationOnce(async (body) =>
    Response.json({ id: JSON.parse(body).id, result: 'accepted' }),
  )
  await expect(dispatchOutbound(actor, peer, key, message)).rejects.toThrow('Unverified')
  expect(send).not.toHaveBeenCalled()
})
it('leaves a lost peer acknowledgement for durable retry without a second POST', async () => {
  setup()
  optIn()
  send.mockRejectedValueOnce(Error('timeout'))
  await expect(dispatchOutbound(actor, peer, key, message)).rejects.toThrow('timeout')
  expect(check).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledOnce()
})
