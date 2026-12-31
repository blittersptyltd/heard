import { NextRequest } from 'next/server'
import { it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from '@/app/api/agents/[agentId]/herd-images/route'
const m = vi.hoisted(() => ({
  who: vi.fn(),
  identity: vi.fn(),
  selection: vi.fn(),
  save: vi.fn(),
  check: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIs: m.who }))
vi.mock('./hermes-image-grants', () => ({
  hermesImageIdentity: m.identity,
  imageSelection: m.selection,
  saveImageSelection: m.save,
}))
vi.mock('./owner-herds', () => ({ checkHerdImageOwner: m.check }))
vi.mock('./owner-access-deps', () => ({ ownerAccessDeps: () => ({}) }))
const creator = '@creator:test',
  agentId = '@ai.summer:test',
  room = '!art:test',
  revision = '425fc110-a622-40a1-abb1-a4783723f321'
const ctx = { params: Promise.resolve({ agentId }) }
const req = (body?: unknown) =>
  new NextRequest('https://heard.test/', {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer test' },
    body: JSON.stringify(body),
  })
const save = () => POST(req({ roomIds: [room, room], revision: null }), ctx)
beforeEach(() => {
  vi.resetAllMocks()
  m.who.mockResolvedValue(creator)
  m.identity.mockResolvedValue({ creator, fingerprint: 'fp' })
  m.selection.mockResolvedValue(null)
  m.check.mockResolvedValue(null)
  m.save.mockResolvedValue(true)
})
it('requires verified creator consent with no other grants', async () => {
  expect((await save()).status).toBe(200)
  expect(m.save).toHaveBeenCalledWith(agentId, creator, null, [room], 'fp', 'test')
  expect(
    (await POST(req({ roomIds: [room], revision: null, canPostAsOwner: true }), ctx)).status,
  ).toBe(400)
})
it('denies disconnected, unauthenticated, cross-owner, noncreator and encrypted cases', async () => {
  m.who.mockResolvedValueOnce(null).mockResolvedValueOnce('@other:test')
  expect((await save()).status).toBe(401)
  expect((await save()).status).toBe(403)
  m.identity.mockResolvedValueOnce(null)
  expect((await save()).status).toBe(403)
  for (const reason of ['not_herd_creator', 'encrypted_herd', 'herd_unavailable']) {
    m.check.mockResolvedValueOnce(reason)
    expect((await save()).status).toBe(403)
  }
  expect(m.save).not.toHaveBeenCalled()
})
it('can revoke offline without leaking stored secrets and rejects stale saves', async () => {
  m.selection.mockResolvedValue({
    room_ids: [room],
    revision,
    fingerprint: 'fp',
    owner_ciphertext: 'secret',
  })
  m.identity.mockResolvedValue(null)
  expect(await (await GET(req(), ctx)).json()).toEqual({
    available: false,
    changed: false,
    roomIds: [room],
    revision,
  })
  expect((await save()).status).toBe(409)
  expect((await POST(req({ roomIds: [], revision }), ctx)).status).toBe(200)
  expect(m.save).toHaveBeenCalledWith(agentId, creator, revision, [], null, 'test')
})
