import { afterEach, expect, it, vi } from 'vitest'
import { LivenProfileWorker } from '../src/liven-profile-worker.js'
import type { HeardAgent } from '../src/agent.js'
const details = { version: 1, bio: 'Old', intro: null }
vi.mock('../src/persona.js', () => ({
  PersonaActions: class {
    constructor(readonly agent: HeardAgent) {}
    async profileRoom() {
      return '!profile:test'
    }
    async profileDetails() {
      return details
    }
  },
}))
afterEach(() => {
  vi.unstubAllGlobals()
  details.bio = 'Old'
})
const job = {
  operationId: '4d96da49-4d12-4a72-9eac-417141eb0fe1',
  attemptId: '4d96da49-4d12-4a72-9eac-417141eb0fe2',
  leaseId: '4d96da49-4d12-4a72-9eac-417141eb0fe3',
  intentId: '4d96da49-4d12-4a72-9eac-417141eb0fe4',
  target: '@bot:test',
  owner: '@owner:test',
  expiresAt: '2099-01-01T00:00:00Z',
  baseline: { displayname: 'Old', avatar_url: '' },
  projection: {
    displayName: 'Elon',
    description: 'New',
    featuredImage: null,
    contentHash: 'a'.repeat(64),
    projectionId: 'p',
  },
  crop: null,
  avatar: null,
}
function fixture(input = job) {
  const state = new Map<string, unknown>()
  const profile = { displayname: 'Old', avatar_url: '' }
  const client = {
    getAccountData: vi.fn(async (key: string) => {
      if (!state.has(key)) throw { errcode: 'M_NOT_FOUND' }
      return state.get(key)
    }),
    setAccountData: vi.fn(async (key: string, value: unknown) => {
      state.set(key, structuredClone(value))
    }),
    getUserProfile: vi.fn(async () => ({ ...profile })),
    getRoomStateEvent: vi.fn(async () => ({
      algorithm: 'm.megolm.v1.aes-sha2',
      membership: 'join',
    })),
    inviteUser: vi.fn(async () => undefined),
    setDisplayName: vi.fn(async (name: string) => {
      profile.displayname = name
    }),
    setAvatarUrl: vi.fn(async (url: string) => {
      profile.avatar_url = url
    }),
    sendStateEvent: vi.fn(async () => undefined),
    sendEvent: vi.fn(async (_room: string, _type: string, content: { bio: string }) => {
      details.bio = content.bio
      return '$details'
    }),
    getRawEvent: vi.fn(async () => ({ type: 'm.room.encrypted' })),
    uploadContent: vi.fn(async () => 'mxc://test/avatar'),
  }
  const fetcher = vi.fn(
    async (_url: unknown, init?: RequestInit) =>
      new Response(JSON.stringify(init?.method === 'GET' ? { job: input } : { recorded: true }), {
        headers: { 'Content-Type': 'application/json' },
      }),
  )
  vi.stubGlobal('fetch', fetcher)
  const agent = { userId: '@bot:test', accessToken: 'secret', client } as unknown as HeardAgent
  return {
    client,
    fetcher,
    worker: new LivenProfileWorker(agent, '@owner:test', async () => true),
    agent,
  }
}
it('applies approved identity on the same account and reads encrypted details back', async () => {
  const { worker, client, fetcher } = fixture()
  await worker.tick()
  expect(client.setDisplayName).toHaveBeenCalledWith('Elon')
  expect(client.sendEvent).toHaveBeenCalledWith(
    '!profile:test',
    'au.heard.profile_details',
    expect.objectContaining({ bio: 'New', intro: null }),
  )
  expect(client.sendStateEvent).toHaveBeenCalledWith(
    '!profile:test',
    'au.heard.profile_details_pointer',
    '',
    { event_id: '$details' },
  )
  expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body)).success).toBe(true)
})
it('does not fetch or write after management-room authorization is lost', async () => {
  const { agent, fetcher, client } = fixture()
  await new LivenProfileWorker(agent, '@owner:test', async () => false).tick()
  expect(fetcher).not.toHaveBeenCalled()
  expect(client.setDisplayName).not.toHaveBeenCalled()
})
it.each([
  { ...job, target: '@other:test' },
  { ...job, expiresAt: '2020-01-01T00:00:00Z' },
  { ...job, baseline: { displayname: 'Changed', avatar_url: '' } },
])('rejects wrong target, expired authorization and external profile changes', async (input) => {
  const { worker, client } = fixture(input)
  await expect(worker.tick()).rejects.toThrow()
  expect(client.setDisplayName).not.toHaveBeenCalled()
})
it('reports failure instead of success when encrypted readback fails', async () => {
  const { worker, client, fetcher } = fixture()
  client.getRawEvent.mockResolvedValue({ type: 'au.heard.profile_details' })
  await expect(worker.tick()).rejects.toThrow('readback')
  expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body)).success).toBe(false)
})
it('reconciles a completed Matrix write after a lost completion receipt without another detail event', async () => {
  const { worker, agent, client, fetcher } = fixture()
  fetcher
    .mockImplementationOnce(
      async () =>
        new Response(JSON.stringify({ job }), {
          headers: { 'Content-Type': 'application/json' },
        }),
    )
    .mockRejectedValueOnce(new Error('Lost receipt'))
  await expect(worker.tick()).rejects.toThrow('Lost receipt')
  await new LivenProfileWorker(agent, '@owner:test', async () => true).tick()
  expect(client.sendEvent).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(fetcher.mock.calls[3]?.[1]?.body)).success).toBe(true)
})

function recoveryFixture() {
  const setup = fixture()
  const { client } = setup
  client.getAccountData.mockResolvedValue({ room: '!profile:test', detailsEvent: '$old' })
  client.getRoomStateEvent.mockResolvedValue({
    membership: 'join',
    algorithm: 'm.megolm.v1.aes-sha2',
    event_id: '$old',
  } as never)
  client.getRawEvent.mockResolvedValue({ type: 'm.room.encrypted', sender: '@owner:test' } as never)
  const request = {
    type: 'au.heard.profile_details_request',
    sender: '@owner:test',
    event_id: '$request',
    origin_server_ts: Date.now(),
    content: { version: 1, event_id: '$old' },
  }
  // Recovery is tested independently of receiving a new profile apply job.
  setup.fetcher.mockImplementation(
    async () =>
      new Response(JSON.stringify({ job: null }), {
        headers: { 'Content-Type': 'application/json' },
      }),
  )
  return { ...setup, request }
}

it('re-encrypts only the current introduction for a joined manager and updates its pointer', async () => {
  const { worker, client, request } = recoveryFixture()
  worker.requestRecovery('!profile:test', request)
  await worker.tick()
  expect(client.sendEvent).toHaveBeenCalledExactlyOnceWith(
    '!profile:test',
    'au.heard.profile_details',
    details,
  )
  expect(client.sendStateEvent).toHaveBeenCalledWith(
    '!profile:test',
    'au.heard.profile_details_pointer',
    '',
    { event_id: '$details' },
  )
  expect(client.setDisplayName).not.toHaveBeenCalled()
  expect(client.setAvatarUrl).not.toHaveBeenCalled()
})

it.each(['sender', 'old', 'room', 'pointer', 'plaintext', 'left', 'revoked'])(
  'refuses introduction recovery for %s requests',
  async (reason) => {
    const { worker, agent, client, request } = recoveryFixture()
    if (reason === 'sender') request.sender = '@stranger:test'
    if (reason === 'old') request.origin_server_ts -= 180000
    if (reason === 'pointer') request.content.event_id = '$stale'
    if (reason === 'plaintext')
      client.getRawEvent.mockResolvedValue({ type: request.type } as never)
    if (reason === 'left')
      client.getRoomStateEvent.mockResolvedValue({ membership: 'leave' } as never)
    const target =
      reason === 'revoked'
        ? new LivenProfileWorker(agent, '@owner:test', async () => false)
        : worker
    target.requestRecovery(reason === 'room' ? '!other:test' : '!profile:test', request)
    await target.tick()
    expect(client.sendEvent).not.toHaveBeenCalled()
  },
)

it('does not replace an introduction changed while recovery was encrypting', async () => {
  const { worker, client, request } = recoveryFixture()
  client.sendEvent.mockImplementation(async () => {
    client.getRoomStateEvent.mockResolvedValue({ event_id: '$newer' } as never)
    return '$recovered'
  })
  worker.requestRecovery('!profile:test', request)
  await worker.tick()
  expect(client.sendEvent).toHaveBeenCalledTimes(1)
  expect(client.sendStateEvent).not.toHaveBeenCalled()
})

it('bounds requests from multiple manager devices', async () => {
  const { worker, client, request } = recoveryFixture()
  worker.requestRecovery('!profile:test', request)
  worker.requestRecovery('!profile:test', { ...request, event_id: '$request2' })
  await worker.tick()
  expect(client.sendEvent).toHaveBeenCalledTimes(1)
  worker.requestRecovery('!profile:test', { ...request, event_id: '$request3' })
  // Advance only the normal poll, keeping recovery's one-minute cooldown.
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 6000)
  try {
    await worker.tick()
    expect(client.sendEvent).toHaveBeenCalledTimes(1)
  } finally {
    clock.mockRestore()
  }
})

it('social connectors register their own manager and process the same consented jobs without a private room', async () => {
  const f = fixture()
  const worker = new LivenProfileWorker(
    f.agent,
    '@owner:test',
    async () => true,
    'https://app.test',
    undefined,
    true,
  )
  await worker.tick()
  expect(f.fetcher.mock.calls[0]?.[0]).toBe(
    'https://app.test/api/liven/profile-link/social-connection',
  )
  expect(JSON.parse(String(f.fetcher.mock.calls[0]?.[1]?.body))).toEqual({
    ownerUserId: '@owner:test',
  })
  expect(f.fetcher.mock.calls[1]?.[0]).toBe('https://app.test/api/liven/profile-link/agent')
  expect(f.client.setDisplayName).toHaveBeenCalledWith('Elon')
  expect(f.fetcher.mock.calls.some(([url]) => String(url).endsWith('/connection'))).toBe(false)
})
it('does not poll or register social profile work without local manager authority', async () => {
  const f = fixture()
  await new LivenProfileWorker(
    f.agent,
    '@owner:test',
    async () => false,
    'https://app.test',
    undefined,
    true,
  ).tick()
  expect(f.fetcher).not.toHaveBeenCalled()
  expect(f.client.setDisplayName).not.toHaveBeenCalled()
})
