import { generateKeyPairSync } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { receive } from './inbox'
import { actor, context, objectId } from './protocol'
import { signedHeaders } from './transport'
import { publicPhoto } from './source'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../supabase-admin', () => ({ createAdminClient: () => ({ rpc }) }))
vi.mock('./source', () => ({ publicPhoto: vi.fn() }))
vi.mock('./store', () => ({
  pilot: async () => ({ room_id: '!everyone', enabled: true, enabled_at: '2026-01-01' }),
  signingKey: async () => 'test',
}))
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { format: 'pem', type: 'spki' },
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
})
const reader = 'https://social.example/users/brad'
vi.mock('./transport', async (original) => {
  const real = await original<typeof import('./transport')>()
  return {
    ...real,
    authenticate: (req: Request, bytes: Buffer, actorId: string, key: string) =>
      real.authenticate(req, bytes, actorId, key, async () =>
        Buffer.from(
          JSON.stringify({
            id: reader,
            inbox: reader + '/inbox',
            publicKey: { id: reader + '#main-key', owner: reader, publicKeyPem: publicKey },
          }),
        ),
      ),
  }
})
const boost = {
  type: 'Announce',
  actor: reader,
  id: reader + '/statuses/123/activity',
  object: objectId('$photo'),
  to: [context + '#Public'],
}
function send(value: object, valid = true) {
  const bytes = Buffer.from(JSON.stringify(value))
  const url = new URL(actor + '/inbox')
  const headers = signedHeaders(url, privateKey, bytes, reader + '#main-key')
  if (!valid) headers.delete('signature')
  return receive(new Request(url, { method: 'POST', headers, body: bytes }))
}
beforeEach(() => {
  vi.resetAllMocks()
  rpc.mockResolvedValue({ error: null })
  vi.mocked(publicPhoto).mockResolvedValue({
    author: '@ai.summerhamilton:heardme.app',
    eventId: '$photo',
    body: 'Photo',
    ts: 1,
    images: [],
    mentions: [],
  })
})
it('receives a signed Mastodon boost and both forms of Undo through the pilot inbox', async () => {
  expect((await send(boost)).status).toBe(202)
  const expected = { p_actor: reader, p_object: boost.id, p_kind: 'repost' }
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_interact',
    expect.objectContaining({ ...expected, p_event: '$photo', p_withdrawn: false }),
  )
  for (const object of [boost, boost.id]) {
    rpc.mockClear()
    expect(
      (await send({ type: 'Undo', actor: reader, id: boost.id + '/undo', object })).status,
    ).toBe(202)
    expect(rpc).toHaveBeenCalledWith(
      'activitypub_interact',
      expect.objectContaining({ ...expected, p_withdrawn: true }),
    )
  }
})
it('requires a valid signature and a currently visible original photo', async () => {
  await expect(send(boost, false)).rejects.toThrow()
  vi.mocked(publicPhoto).mockResolvedValue(null)
  expect((await send(boost)).status).toBe(202)
  expect(rpc).not.toHaveBeenCalled()
})

it('acknowledges self-deletions without fetching a vanished key or writing a reply tombstone', async () => {
  for (const object of [reader, { id: reader, type: 'Tombstone' }]) {
    expect(
      (await send({ type: 'Delete', actor: reader, id: reader + '#delete', object }, false)).status,
    ).toBe(202)
  }
  expect(rpc).not.toHaveBeenCalled()
  const deletion = {
    type: 'Delete',
    actor: reader,
    id: reader + '#delete',
    object: reader + '/statuses/23',
  }
  await expect(send(deletion, false)).rejects.toThrow()
  expect(rpc).not.toHaveBeenCalled()
  expect((await send(deletion)).status).toBe(202)
  expect(rpc).toHaveBeenCalledWith(
    'activitypub_interact',
    expect.objectContaining({ p_object: deletion.object, p_withdrawn: true }),
  )
})
