import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({
  whoIs: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  check: vi.fn(),
  checkCreator: vi.fn(),
  inspect: vi.fn(),
  update: vi.fn(),
}))
vi.mock('@/lib/server/matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('@/lib/server/agent-deps', () => ({ realAgentDeps: () => ({ get: mocks.get }) }))
vi.mock('@/lib/server/agents', () => ({ setPostAsOwner: mocks.set }))
vi.mock('@/lib/server/owner-herds', () => ({
  checkHerdImageOwner: mocks.checkCreator,
  checkOwnerHerd: mocks.check,
}))
vi.mock('@/lib/server/owner-access-deps', () => ({ ownerAccessDeps: () => ({}) }))
import { POST } from '@/app/api/agents/[agentId]/permissions/route'
const body = { canPostAsOwner: false, ownerHerdIds: ['!herd:test'], canUpdateOwnerProfile: false }
const request = (data: unknown = body) =>
  new NextRequest('https://heard.test/api/agents/agent/permissions', {
    method: 'POST',
    headers: { Authorization: 'Bearer owner-token', 'content-type': 'application/json' },
    body: JSON.stringify(data),
  })
const ctx = { params: Promise.resolve({ agentId: '@agent.brad.helper:test' }) }
beforeEach(() => {
  vi.clearAllMocks()
  mocks.whoIs.mockResolvedValue('@brad:test')
  mocks.get.mockResolvedValue({ owner_user_id: '@brad:test', owner_herd_ids: [] })
  mocks.check.mockResolvedValue({ reason: null })
  mocks.set.mockResolvedValue({ status: 200, agent: body })
})
it('denies unauthenticated callers and other owners before touching grants', async () => {
  mocks.whoIs.mockResolvedValue(null)
  expect((await POST(request(), ctx)).status).toBe(401)
  mocks.whoIs.mockResolvedValue('@other:test')
  expect((await POST(request(), ctx)).status).toBe(403)
  expect(mocks.set).not.toHaveBeenCalled()
  expect(mocks.check).not.toHaveBeenCalled()
})
it('rejects malformed grants and validates new community grants with the owner token', async () => {
  expect((await POST(request({ ...body, ownerHerdIds: ['not-a-room'] }), ctx)).status).toBe(400)
  expect((await POST(request(), ctx)).status).toBe(200)
  expect(mocks.check).toHaveBeenCalledWith({}, 'owner-token', '@brad:test', '!herd:test')
  expect(mocks.set).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      actorUserId: '@brad:test',
      agentUserId: '@agent.brad.helper:test',
      enabled: false,
      canUpdateOwnerProfile: false,
      ownerHerdIds: ['!herd:test'],
    }),
  )
})
it('rejects an unavailable new community and allows removing an unavailable old grant', async () => {
  mocks.check.mockResolvedValue({ reason: 'encrypted_herd' })
  expect((await POST(request(), ctx)).status).toBe(403)
  expect(mocks.set).not.toHaveBeenCalled()
  mocks.get.mockResolvedValue({ owner_user_id: '@brad:test', owner_herd_ids: ['!herd:test'] })
  expect((await POST(request({ ...body, ownerHerdIds: [] }), ctx)).status).toBe(200)
})

it('requires an owner and a boolean value for the any-community permission', async () => {
  expect((await POST(request({ ...body, canPostInAnyHerd: 'true' }), ctx)).status).toBe(400)
  expect(
    (await POST(request({ ...body, ownerHerdIds: [], canPostInAnyHerd: true }), ctx)).status,
  ).toBe(200)
  expect(mocks.set).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ canPostInAnyHerd: true, ownerHerdIds: [], enabled: false }),
  )
  mocks.whoIs.mockResolvedValue('@other:test')
  expect((await POST(request({ ...body, canPostInAnyHerd: true }), ctx)).status).toBe(403)
})

it('requires the artwork migration and a live creator check only for new image grants', async () => {
  const change = { ...body, ownerHerdIds: [], herdImageIds: ['!garden:test'] }
  expect((await POST(request(change), ctx)).status).toBe(409)
  mocks.get.mockResolvedValue({ owner_user_id: '@brad:test', herd_image_ids: [] })
  mocks.checkCreator.mockResolvedValue('not_herd_creator')
  expect((await POST(request(change), ctx)).status).toBe(403)
  expect(mocks.set).not.toHaveBeenCalled()
  mocks.checkCreator.mockResolvedValue(null)
  expect((await POST(request(change), ctx)).status).toBe(200)
  expect(mocks.checkCreator).toHaveBeenCalledWith({}, 'owner-token', '@brad:test', '!garden:test')
  expect(mocks.check).not.toHaveBeenCalled()
})
