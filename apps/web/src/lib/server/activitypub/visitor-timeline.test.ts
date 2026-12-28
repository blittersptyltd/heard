import { afterEach, expect, it, vi } from 'vitest'
import { matrixGet, requestPilotCheck } from '../public-profile'
import { readTimeline, runPublicRead } from './public-read'
import { domain } from './protocol'

vi.mock('../public-profile', async (load) => ({
  ...(await load<typeof import('../public-profile')>()),
  matrixGet: vi.fn(),
  requestPilotCheck: vi.fn(),
}))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

function setup() {
  vi.stubEnv('HEARD_FEDERATION_PILOT', 'braddown')
  const sender = '@demo:' + domain
  const state = [
    ['au.heard.group', { kind: 'profile', audience: 'everyone' }],
    ['m.room.join_rules', { join_rule: 'public' }],
    ['m.room.history_visibility', { history_visibility: 'world_readable' }],
    ['au.heard.profile_details_pointer', { event_id: '$bio' }],
  ].map(([type, content]) => ({ type, content, sender, state_key: '' }))
  const events = Array.from({ length: 11 }, (_, i) => ({
    type: 'au.heard.post',
    sender,
    event_id: '$' + i,
    origin_server_ts: 1000 - i,
    content: { body: 'Post ' + i },
  }))
  const data = { state, events, room: '!public', hidden: new Set(['$2', '$8']) }
  const read = vi.fn(async (path: string) => {
    if (path.includes('/directory/')) return Response.json({ room_id: data.room })
    if (path.endsWith('/state')) return Response.json(data.state)
    if (path.includes('/profile/')) return Response.json({ displayname: 'Demo User' })
    if (path.includes('/event/')) return Response.json({}, { status: 404 })
    if (path.includes('/messages?')) return Response.json({ chunk: data.events })
    if (path.includes('/context/')) {
      const event = decodeURIComponent(path.split('/context/')[1]!.split('?')[0]!)
      return Response.json({ state: data.hidden.has(event) ? [] : state })
    }
    throw Error('Unexpected read')
  })
  const gateway = vi.mocked(requestPilotCheck)
  gateway.mockImplementation(async (raw) =>
    Response.json(await runPublicRead(JSON.parse(raw), read)),
  )
  return { gateway, read, data }
}

it('makes a single trip for the checked first page and defers older posts', async () => {
  const { gateway, read } = setup()
  const first = await readTimeline('demo')
  expect(first?.displayName).toBe('Demo User')
  expect(first?.posts.map((p) => p.eventId)).toEqual(['$0', '$1', '$3'])
  expect(gateway).toHaveBeenCalledTimes(1)
  expect(read.mock.calls.filter(([p]) => p.includes('/context/'))).toHaveLength(4)
  expect((await first?.more?.())?.map((p) => p.eventId)).toEqual([
    '$4',
    '$5',
    '$6',
    '$7',
    '$9',
    '$10',
  ])
  expect(gateway).toHaveBeenCalledTimes(2)
  expect(matrixGet).not.toHaveBeenCalled()
})

it('treats a private room as final and rechecks even after a successful read', async () => {
  const { data, gateway } = setup()
  const first = await readTimeline('demo')
  data.state = []
  await expect(first?.more?.()).rejects.toThrow('Profile changed')
  expect(await readTimeline('demo')).toBeNull()
  expect(gateway).toHaveBeenCalledTimes(3)
  expect(matrixGet).not.toHaveBeenCalled()
})

it('does not attach an older page from a different room or a missing cursor', async () => {
  const { data } = setup()
  const first = await readTimeline('demo')
  data.room = '!changed'
  await expect(first?.more?.()).rejects.toThrow('Profile changed')
  data.room = '!public'
  data.events = data.events.filter((e) => e.event_id !== '$3')
  await expect(first?.more?.()).rejects.toThrow('Profile changed')
})

it('uses ordinary local visibility checks if the worker does not support timeline reads', async () => {
  const { gateway } = setup()
  gateway.mockResolvedValueOnce(new Response(null, { status: 503 }))
  vi.mocked(matrixGet).mockResolvedValueOnce(new Response(null, { status: 404 }))
  expect(await readTimeline('demo')).toBeNull()
  expect(matrixGet).toHaveBeenCalledTimes(1)
})

it('rejects extra paths and untrusted cursor shapes before any worker read', async () => {
  const { read } = setup()
  const q = { op: 'read', kind: 'timeline', username: 'demo', id: crypto.randomUUID() }
  await expect(runPublicRead({ ...q, path: '/other' }, read)).rejects.toThrow()
  await expect(runPublicRead({ ...q, after: 'invalid' }, read)).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
})
