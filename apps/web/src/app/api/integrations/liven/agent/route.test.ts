import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from './route'

const mocks = vi.hoisted(() => ({
  identity: vi.fn(),
  roles: vi.fn(),
  connection: vi.fn(),
  result: vi.fn(),
  query: vi.fn(),
}))
vi.mock('@/lib/server/matrix-auth', () => ({ whoIs: mocks.identity }))
vi.mock('@/lib/server/profile-oauth', () => ({
  issuerEnabled: () => true,
  boundedText: (r: Request) => r.text(),
  oauthResponse: (v: unknown, status = 200) => Response.json(v, { status }),
}))
vi.mock('@/lib/server/liven-account', async (original) => ({
  ...(await original<typeof import('@/lib/server/liven-account')>()),
  agentsFor: mocks.roles,
  connection: mocks.connection,
}))
vi.mock('@/lib/server/liven-production', async (original) => ({
  ...(await original<typeof import('@/lib/server/liven-production')>()),
  productionRequest: mocks.result,
}))
vi.mock('@/lib/server/supabase-admin', () => ({ createAdminClient: () => ({ from: mocks.query }) }))

const direct = '@ai.hm_summer:example.test'
const social = '@ai.summer:example.test'
const chats = [
  { agent_id: direct, chat: 'original' },
  { agent_id: social, chat: 'social' },
]
beforeEach(() => {
  vi.resetAllMocks()
  mocks.roles.mockResolvedValue(
    new Map([
      [direct, 'direct'],
      [social, 'social'],
    ]),
  )
  mocks.connection.mockResolvedValue({ id: 'account' })
  mocks.result.mockResolvedValue({ result: { ok: true } })
})
async function run(identity: string, allowed: boolean, stillLinked = true) {
  mocks.identity.mockResolvedValue(identity)
  const member = chats.filter((c) => c.agent_id === identity)
  const row = {
    connection_id: 'account',
    character_id: 'summer',
    agent_id: direct,
    production_allowed: allowed,
    production_pair_id: 'pair',
    liven_account_connections: { owner_id: 'owner' },
    chats,
    recipient: member,
  }
  const q = {
    select: () => q,
    eq: () => q,
    match: () => q,
    maybeSingle: () => q,
    update: () => q,
    throwOnError: vi
      .fn()
      .mockResolvedValueOnce({ data: member.length ? row : null })
      .mockResolvedValueOnce({ data: stillLinked ? { recipient: member } : null }),
  }
  mocks.query.mockReturnValue(q)
  return POST(
    new NextRequest('https://heardme.app/api/integrations/liven/agent', {
      method: 'POST',
      body: JSON.stringify({ action: 'call', name: 'liven_read_shoot', arguments: {} }),
    }),
  )
}
it.each([
  [social, true],
  [direct, false],
] as const)('denies production for %s with permission %s', async (identity, enabled) => {
  expect((await run(identity, enabled)).status).toBe(403)
  expect(mocks.result).not.toHaveBeenCalled()
})
it('runs the permitted Direct tool and withholds its response if unlinked during the call', async () => {
  const res = await run(direct, true, false)
  expect(await res.json()).toEqual({ linked: false })
  expect(mocks.result).toHaveBeenCalledOnce()
})
it('delivers a permitted production result only to the linked Direct identity', async () => {
  const res = await run(direct, true)
  expect(await res.json()).toMatchObject({ linked: true, syncProfile: false, result: { ok: true } })
})
