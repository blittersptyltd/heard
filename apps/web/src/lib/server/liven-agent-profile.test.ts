import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST, PATCH } from '@/app/api/liven/profile-link/agent/route'
const owner = '@brad:test'
const target = '@elon:test'
const mocks = vi.hoisted(() => ({
  who: vi.fn(),
  control: vi.fn(),
  db: vi.fn(),
  preview: vi.fn(),
  encrypt: vi.fn(),
  binding: vi.fn(),
}))
vi.mock('./liven-preview', () => ({ loadLivenPreview: mocks.preview }))
vi.mock('./secrets', () => ({ encryptSecret: mocks.encrypt, decryptSecret: vi.fn() }))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.who }))
vi.mock('./liven-connector', () => ({ connectorBinding: mocks.binding }))
vi.mock('./liven-link-deps', () => ({ realLivenLinkDeps: () => ({ canControl: mocks.control }) }))
vi.mock('./supabase-admin', () => ({ createAdminClient: mocks.db }))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.binding.mockResolvedValue(null)
  mocks.control.mockImplementation(async (actor, user) =>
    actor === owner && user === target ? 'managed_agent' : null,
  )
  mocks.db.mockReturnValue({
    from: vi.fn(() => {
      throw new Error('Unexpected database access')
    }),
  })
})
it.each([GET, POST, PATCH])(
  'rejects an unrelated authenticated account before database access',
  async (handler) => {
    mocks.who.mockResolvedValue('@other:test')
    const result = await handler(new NextRequest('https://heard.test/api/liven/profile-link/agent'))
    expect(result.status).toBe(409)
  },
)
it.each([GET, POST, PATCH])('rejects unauthenticated requests', async (handler) => {
  mocks.who.mockResolvedValue(null)
  const result = await handler(new NextRequest('https://heard.test/api/liven/profile-link/agent'))
  expect(result.status).toBe(409)
  expect(mocks.db).not.toHaveBeenCalled()
})
it('does not let the manager impersonate a connector completion', async () => {
  mocks.who.mockResolvedValue(owner)
  expect(
    (await PATCH(new NextRequest('https://heard.test/api/liven/profile-link/agent'))).status,
  ).toBe(409)
})
it('does not let the connector submit user Apply consent', async () => {
  mocks.who.mockResolvedValue(target)
  expect(
    (await POST(new NextRequest('https://heard.test/api/liven/profile-link/agent'))).status,
  ).toBe(409)
})

const request = {
  intentId: '11111111-1111-4111-8111-111111111111',
  operationId: '22222222-2222-4222-8222-222222222222',
  projectionId: 'projection',
  contentHash: 'a'.repeat(64),
  crop: null,
  baseline: { displayname: 'Elon', avatar_url: '' },
}
function postRequest() {
  return new NextRequest('https://heard.test/api/liven/profile-link/agent', {
    method: 'POST',
    body: JSON.stringify(request),
  })
}
it('queues the approved preview encrypted for the existing target', async () => {
  mocks.who.mockResolvedValue(owner)
  mocks.preview.mockResolvedValue({
    targetUserId: target,
    projection: { ...request, featuredImage: null },
  })
  mocks.encrypt.mockReturnValue('encrypted')
  const insert = vi.fn().mockResolvedValue({ error: null })
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    insert,
  }
  query.select.mockReturnValue(query)
  query.eq.mockReturnValue(query)
  mocks.db.mockReturnValue({ from: () => query })
  expect((await POST(postRequest())).status).toBe(200)
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({
      actor_user_id: owner,
      target_user_id: target,
      request_ciphertext: 'encrypted',
      id: request.operationId,
    }),
  )
  expect(JSON.parse(mocks.encrypt.mock.calls[0]![0])).toEqual({ request, source: null })
})
it('rejects a preview belonging to another target before writing', async () => {
  mocks.who.mockResolvedValue(owner)
  mocks.preview.mockResolvedValue({ targetUserId: '@someone:test', projection: request })
  expect((await POST(postRequest())).status).toBe(409)
  expect(mocks.encrypt).not.toHaveBeenCalled()
})
