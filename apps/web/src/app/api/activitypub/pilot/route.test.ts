import { it, expect, vi, afterEach } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { POST } from './route'
import { signedHeaders } from '@/lib/server/activitypub/transport'
import { pilotInbox, pilotActor } from '@/lib/server/activitypub/direct'
import { objectId } from '@/lib/server/activitypub/protocol'
import { writeInteraction } from '@/lib/server/activitypub/interactions'

vi.mock('@/lib/server/activitypub/store', () => ({
  pilot: async () => ({
    room_id: '!profile',
    kind: 'Person',
    enabled: true,
    signing_key: 'encrypted',
  }),
}))
vi.mock('@/lib/server/activitypub/inbox', () => ({
  receive: async () => new Response(null, { status: 202 }),
}))
vi.mock('@/lib/server/activitypub/interactions', async (original) => ({
  ...(await original<typeof import('@/lib/server/activitypub/interactions')>()),
  writeInteraction: vi.fn(),
}))
const secret = 'a'.repeat(44)
function post(message: object, token = secret) {
  return POST(
    new Request('https://heardme.app/api/activitypub/pilot', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(message),
    }),
  )
}
afterEach(() => vi.unstubAllEnvs())
it('gates writes on the dedicated server credential, original envelope, pilot room and target', async () => {
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  vi.stubEnv('HEARD_INBOX_SECRET', secret)
  const actor = 'https://remote.example/user'
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString()
  const bytes = Buffer.from(
    JSON.stringify({
      actor,
      id: actor + '/like',
      type: 'Like',
      object: objectId('$a', pilotActor),
    }),
  )
  const headers = Object.fromEntries(signedHeaders(new URL(pilotInbox), key, bytes, actor + '#key'))
  const message = { op: 'delivery', room: '!profile', body: bytes.toString('base64'), headers }
  expect((await post(message, 'x'.repeat(44))).status).toBe(403)
  expect((await post({ ...message, room: '!other' })).status).toBe(404)
  expect((await post({ ...message, headers: { ...headers, digest: 'bad' } })).status).toBe(400)
  expect((await post({ ...message, room: undefined })).status).toBe(202)
  expect(writeInteraction).not.toHaveBeenCalled()
  expect((await post(message)).status).toBe(202)
  expect(writeInteraction).toHaveBeenCalledTimes(1)
  vi.stubEnv('HEARD_FEDERATION_PILOT', '')
  expect((await post(message)).status).toBe(403)
})

const session = vi.hoisted(() => ({ matrixGet: vi.fn(), requestPilotCheck: vi.fn() }))
vi.mock('@/lib/server/public-profile', () => session)
it('drains cloned Matrix responses and returns no session material', async () => {
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  vi.stubEnv('HEARD_INBOX_SECRET', secret)
  const check = Response.json({ user_id: '@service:heardme.app' })
  const pushed = Response.json({})
  const retained = [check.clone(), pushed.clone()]
  session.matrixGet.mockResolvedValueOnce(check)
  session.requestPilotCheck.mockResolvedValueOnce(pushed)
  const nonce = crypto.randomUUID()
  const res = await post({ op: 'session', nonce })
  expect(res.status).toBe(204)
  expect(await res.text()).toBe('')
  expect(session.requestPilotCheck).toHaveBeenCalledWith(
    JSON.stringify({ session: nonce, room: '!profile' }),
    true,
  )
  expect(check.bodyUsed && pushed.bodyUsed).toBe(true)
  await Promise.all(retained.map((r) => r.text()))
}, 1500)
