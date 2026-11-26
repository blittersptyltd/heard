import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({
  who: vi.fn(),
  db: vi.fn(),
  rpc: vi.fn(),
  list: vi.fn(),
  review: vi.fn(),
  deps: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.who }))
vi.mock('./env', () => ({
  serverEnv: () => ({ OPERATOR_USER_IDS: '@brad:heardme.app', IP_HASH_SALT: 'test-salt' }),
}))
vi.mock('./supabase-admin', () => ({ createAdminClient: mocks.db }))
vi.mock('./invite-requests', () => ({
  listInviteRequests: mocks.list,
  reviewInviteRequest: mocks.review,
  inviteReviewDeps: mocks.deps,
}))
import { POST as submit } from '@/app/api/invite-requests/route'
import { GET, POST } from '@/app/api/operator/invite-requests/route'
const input = {
  name: 'Alex',
  email: ' Alex@Example.com ',
  reason: 'I would like to join a community about photography.',
}
function request(body: unknown = input, path = '/api/invite-requests') {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '192.0.2.1' },
    body: JSON.stringify(body),
  })
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.db.mockReturnValue({ rpc: mocks.rpc })
  mocks.rpc.mockResolvedValue({ data: true, error: null })
})
describe('public invitation requests', () => {
  it('accepts without login, normalizes email and stores only a salted IP hash', async () => {
    const response = await submit(request())
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ received: true })
    expect(mocks.rpc).toHaveBeenCalledWith('submit_invite_request', {
      p_name: 'Alex',
      p_email: 'alex@example.com',
      p_reason: input.reason,
      p_ip_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(mocks.who).not.toHaveBeenCalled()
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
  it('rejects malformed, blank and oversized requests before database access', async () => {
    for (const body of [
      { ...input, reason: ' ' },
      { ...input, email: 'bad' },
      { ...input, reason: 'x'.repeat(9000) },
      { ...input, status: 'invited' },
    ]) {
      expect((await submit(request(body))).status).toBeGreaterThanOrEqual(400)
    }
    expect(mocks.db).not.toHaveBeenCalled()
  })
  it('honors atomic rate limiting and does not turn database errors into success', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null })
    expect((await submit(request())).status).toBe(429)
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'failure' } })
    expect((await submit(request())).status).toBe(503)
  })
})
describe('operator invitation queue authorization', () => {
  it.each([null, '@member:heardme.app', '@brad:other.example'])(
    'denies %s before accessing private requests or sending',
    async (user) => {
      mocks.who.mockResolvedValue(user)
      for (const method of [GET, POST]) {
        const response = await method(
          request({ id: 'x', action: 'approve' }, '/api/operator/invite-requests'),
        )
        expect(response.status).toBe(user ? 403 : 401)
      }
      expect(mocks.deps).not.toHaveBeenCalled()
      expect(mocks.list).not.toHaveBeenCalled()
      expect(mocks.review).not.toHaveBeenCalled()
    },
  )
  it('uses the authenticated operator rather than a submitted identity', async () => {
    mocks.who.mockResolvedValue('@brad:heardme.app')
    mocks.deps.mockReturnValue({})
    mocks.review.mockResolvedValue({ message: 'Sent' })
    const body = { id: '11111111-1111-4111-8111-111111111111', action: 'approve' }
    expect((await POST(request(body, '/api/operator/invite-requests'))).status).toBe(200)
    expect(mocks.review).toHaveBeenCalledWith({}, '@brad:heardme.app', body)
  })
})
