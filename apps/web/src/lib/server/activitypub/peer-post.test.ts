import { afterEach, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/activitypub/peer-post/[profile]/[form]/[event]/route'
import { requestPilotCheck, matrixGet } from '../public-profile'
import { runPublicRead } from './public-read'
import { username, owner, objectId, discoveryId } from './protocol'
import { peerPost } from './peer-routing'

const registration = vi.hoisted(() => vi.fn())
vi.mock('./post-registration', () => ({
  readRegistration: registration,
  heardProduction: () => true,
}))
vi.mock('./store', () => ({ federationEnabled: () => true }))
vi.mock('../public-profile', async (original) => ({
  ...(await original<typeof import('../public-profile')>()),
  requestPilotCheck: vi.fn(),
  matrixGet: vi.fn(),
}))

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

it('limits post hints to configured peers and canonical paths', () => {
  vi.stubEnv('HEARD_DIRECT_PEERS', ' OTHER.example , town.example')
  for (const prefix of ['$', '%24'])
    expect(peerPost(new URL('https://town.example/ap/demo/posts/' + prefix + 'abc'))).toBe(true)
  for (const address of [
    'town.example.com/ap/demo/posts/$abc',
    'town.example/ap/demo/posts/abc',
    'town.example/ap/demo/posts/$abc?query',
    'town.example/ap/demo/inbox',
  ])
    expect(peerPost(new URL('https://' + address))).toBe(false)
})

it('uses one fresh worker check per registered peer read, and stops on a denial', async () => {
  vi.stubEnv('HEARD_DIRECT_PEERS', 'town.example')
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  vi.stubEnv('HEARD_PUBLIC_READS', '1')
  const row = { username, kind: 'Service', room_id: '!photo', enabled: true }
  registration.mockResolvedValue(row)
  const state = [
    ['au.heard.group', { kind: 'profile', audience: 'everyone' }],
    ['m.room.join_rules', { join_rule: 'public' }],
    ['m.room.history_visibility', { history_visibility: 'world_readable' }],
  ].map(([type, content]) => ({ type, content, sender: owner, state_key: '' }))
  const event = {
    event_id: '$post',
    type: 'au.heard.post',
    sender: owner,
    content: { body: 'Example' },
    origin_server_ts: Date.now(),
  }
  let visible = true
  const read = vi.fn(async (path: string) => {
    if (path.includes('/directory/')) return Response.json({ room_id: row.room_id })
    if (path.endsWith('/state')) return Response.json(visible ? state : [])
    if (path.includes('/context/')) return Response.json({ state, event })
    if (path.includes('/relations/')) return Response.json({ chunk: [] })
    throw Error('Unexpected read')
  })
  const check = vi.mocked(requestPilotCheck)
  check.mockImplementation(async (raw) => Response.json(await runPublicRead(JSON.parse(raw), read)))
  const get = (form: string) =>
    GET(
      new Request(objectId('$post'), {
        headers: { signature: 'untrusted', 'x-heard-route': 'direct-v1' },
      }),
      { params: Promise.resolve({ profile: username, form, event: 'post' }) },
    )
  expect((await get('invalid')).status).toBe(404)
  expect(registration).not.toHaveBeenCalled()
  expect(await (await get('encoded')).json()).toMatchObject({
    id: objectId('$post'),
    content: '<p>Example</p>',
  })
  expect(check).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(4)
  expect(await (await get('literal')).json()).toMatchObject({
    id: discoveryId('$post', 'https://heardme.app/ap/' + username),
  })
  visible = false
  expect((await get('encoded')).status).toBe(404)
  expect(check).toHaveBeenCalledTimes(3)
  expect(read).toHaveBeenCalledTimes(10)
  registration
    .mockResolvedValueOnce({ ...row, enabled: false })
    .mockRejectedValueOnce(Error('Unavailable'))
  expect((await get('literal')).status).toBe(404)
  expect((await get('literal')).status).toBe(503)
  expect(check).toHaveBeenCalledTimes(3)
  expect(matrixGet).not.toHaveBeenCalled()
})

vi.mock('@/lib/server/automation', () => ({ visiblePosts: async (posts: unknown[]) => posts }))
