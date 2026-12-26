import { afterEach, expect, it, vi } from 'vitest'
import type { HeardAgent } from '../src/agent.js'
import { ProfileConnection } from '../src/profile-connection.js'

afterEach(() => vi.unstubAllGlobals())
const agent = {
  accessToken: 'test',
  userId: '@ai.persona:test',
  activity: { store: { get: vi.fn(), set: vi.fn() } },
} as unknown as HeardAgent

it.each([
  [undefined, 'social-connection', { ownerUserId: '@owner:test' }],
  ['!room:test', 'connection', { roomId: '!room:test' }],
] as const)('renews the account binding for %s', async (room, route, body) => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ linked: false }))
  vi.stubGlobal('fetch', request)
  const connection = new ProfileConnection(
    agent,
    '@owner:test',
    async () => true,
    'https://heard.test',
    room,
  )
  await connection.tick()
  expect(request).toHaveBeenCalledWith(
    'https://heard.test/api/agents/bindings/' + route,
    expect.objectContaining({ method: 'POST', body: JSON.stringify(body), redirect: 'error' }),
  )
})

it('requires local owner authority to register', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  await new ProfileConnection(agent, '@owner:test', async () => false, 'https://heard.test').tick()
  expect(request).not.toHaveBeenCalled()
})

it('sets up tools only after Heard confirms a linked character', async () => {
  const onLinked = vi.fn(async () => {})
  const request = vi
    .fn()
    .mockImplementation(async (url: unknown) =>
      String(url).includes('/bindings/')
        ? new Response(null, { status: 204 })
        : Response.json({ linked: true, character: 'nova', mode: 'on-demand', syncProfile: false }),
    )
  vi.stubGlobal('fetch', request)
  const connect = () =>
    new ProfileConnection(
      agent,
      '@owner:test',
      async () => true,
      'https://heard.test',
      '!room:test',
      onLinked,
    ).tick()
  await connect()
  expect(onLinked).toHaveBeenCalledWith('nova')
  onLinked.mockClear()
  request.mockImplementation(async (url: unknown) =>
    String(url).includes('/bindings/')
      ? new Response(null, { status: 204 })
      : Response.json({ linked: false }),
  )
  await connect()
  expect(onLinked).not.toHaveBeenCalled()
})
