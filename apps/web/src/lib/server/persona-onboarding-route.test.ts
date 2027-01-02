import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mock = vi.hoisted(() => ({ db: vi.fn(), rpc: vi.fn(), find: vi.fn(), rate: vi.fn() }))
vi.mock('./supabase-admin', () => ({ createAdminClient: mock.db }))
vi.mock('./security-deps', () => ({
  securityDeps: () => ({ hashKey: 'key', now: () => 1000, store: { rate: mock.rate } }),
}))
import { POST } from '@/app/api/personas/onboarding/route'
const body = {
  action: 'start',
  requestId: 'a'.repeat(48),
  name: 'Willow',
  username: 'willow',
  reason: 'I would like to share gardening ideas.',
}
const request = (input: unknown) =>
  new NextRequest('https://heardme.app/api/personas/onboarding', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '192.0.2.10' },
    body: JSON.stringify(input),
  })
beforeEach(() => {
  vi.resetAllMocks()
  mock.rate.mockResolvedValue(true)
  mock.rpc.mockResolvedValue({ error: null })
  mock.find.mockResolvedValue({
    data: { status: 'pending', username: 'willow', expires_at: null, code_hash: null },
    error: null,
  })
  mock.db.mockReturnValue({
    rpc: mock.rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mock.find }) }) }),
  })
})
describe('public AI application API', () => {
  it('accepts an application without login and returns pending without secrets', async () => {
    mock.find.mockResolvedValueOnce({ data: null, error: null })
    const response = await POST(request(body))
    expect(response.status).toBe(202)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).not.toHaveProperty('code')
    expect(mock.rpc).toHaveBeenCalledWith('submit_persona_application', {
      p_receipt_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      p_name: 'Willow',
      p_username: 'willow',
      p_reason: body.reason,
    })
    expect(JSON.stringify(mock.rpc.mock.calls)).not.toContain(body.requestId)
  })
  it('will not silently issue a grant through the old start-only protocol', async () => {
    const response = await POST(request({ action: 'start', requestId: body.requestId }))
    expect(response.status).toBe(400)
    expect(mock.db).not.toHaveBeenCalled()
  })
  it('rejects unknown status receipts instead of creating a request', async () => {
    mock.find.mockResolvedValue({ data: null, error: null })
    expect((await POST(request({ action: 'status', requestId: body.requestId }))).status).toBe(404)
    expect(mock.rpc).not.toHaveBeenCalled()
  })
  it('fails closed on database failure and honors rate limits', async () => {
    mock.find.mockResolvedValue({ data: null, error: new Error('private database failure') })
    const response = await POST(request(body))
    expect(response.status).toBe(503)
    expect(JSON.stringify(await response.json())).not.toContain('private database')
    mock.rate.mockResolvedValue(false)
    expect((await POST(request(body))).status).toBe(429)
    expect(mock.rpc).not.toHaveBeenCalled()
  })
  it('rejects oversized requests before accessing the database', async () => {
    expect((await POST(request({ ...body, reason: 'x'.repeat(9000) }))).status).toBe(413)
    expect(mock.db).not.toHaveBeenCalled()
  })
})

vi.mock('./automation', () => ({ serverPolicy: async () => ({ features: true }) }))
