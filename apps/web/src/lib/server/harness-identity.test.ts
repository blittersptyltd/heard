import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ who: vi.fn(), from: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.who }))
vi.mock('./supabase-admin', () => ({ createAdminClient: () => ({ from: mocks.from }) }))
import { GET, POST } from '@/app/api/agents/harness-identity/route'
const owner = '@owner:test'
const direct = '@ai.hm_0123456789abcdef0123:test'
const social = '@ai.summer:test'
const fingerprint = 'a'.repeat(64)
function request(data?: object) {
  return new NextRequest(
    'https://heard.test/api/agents/harness-identity',
    data && { method: 'POST', body: JSON.stringify(data) },
  )
}
beforeEach(() => vi.resetAllMocks())
it('only writes the authenticated connector identity', async () => {
  mocks.who.mockResolvedValue(social)
  const upsert = vi.fn().mockResolvedValue({ error: null })
  mocks.from.mockReturnValue({ upsert })
  const res = await POST(request({ userId: direct, owner, harness: 'hermes', fingerprint }))
  expect(res.status).toBe(204)
  expect(upsert).toHaveBeenCalledWith({
    user_id: social,
    owner_user_id: owner,
    harness: 'hermes',
    fingerprint,
  })
})
it('rejects unauthenticated callers and human accounts', async () => {
  mocks.who.mockResolvedValueOnce(null).mockResolvedValueOnce(owner)
  expect((await GET(request())).status).toBe(401)
  expect((await POST(request({ owner, harness: 'hermes', fingerprint }))).status).toBe(403)
  expect(mocks.from).not.toHaveBeenCalled()
})
it('requires an active assistant owned by the same manager', async () => {
  mocks.who.mockResolvedValue('@agent.owner.bot:test')
  const maybeSingle = vi
    .fn()
    .mockResolvedValue({ data: { owner_user_id: '@other:test', revoked_at: null } })
  mocks.from.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) })
  expect((await POST(request({ owner, harness: 'grokbot', fingerprint }))).status).toBe(403)
  expect(mocks.from).not.toHaveBeenCalledWith('agent_harness_identities')
})
it('reads only the signed-in owner’s reports and withholds the matching fingerprint', async () => {
  mocks.who.mockResolvedValue(owner)
  const eq = vi
    .fn()
    .mockResolvedValue({
      count: 2,
      data: [direct, social].map((user_id) => ({ user_id, harness: 'hermes', fingerprint })),
    })
  mocks.from.mockReturnValue({ select: () => ({ eq }) })
  const res = await GET(request())
  expect(eq).toHaveBeenCalledWith('owner_user_id', owner)
  expect(await res.json()).toEqual({
    reportedIds: [direct, social],
    links: [{ directUserId: direct, socialUserId: social }],
  })
})
